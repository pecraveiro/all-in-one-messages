import type { Account, Chat, ServerEvent } from './model.js';
import type { Connector, OutgoingFile } from './connectors/types.js';
import type { Store } from './store/db.js';

/**
 * Owns the connectors, mirrors everything they produce into the store and
 * fans out live events to subscribers (the WebSocket clients).
 */
export class Hub {
  private connectors = new Map<string, Connector>();
  private listeners = new Set<(e: ServerEvent) => void>();

  constructor(private store: Store) {}

  subscribe(fn: (e: ServerEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: ServerEvent) {
    for (const fn of this.listeners) fn(e);
  }

  private syncs = new Map<string, Promise<void>>();

  async add(connector: Connector) {
    const accountId = connector.account.id;
    this.connectors.set(accountId, connector);

    connector.on('status', (account) => {
      this.emit({ type: 'account', account });
      // Sync whenever the account becomes ready: right away for a saved
      // session, or later once an interactive login finishes.
      if (account.status === 'connected') this.syncs.set(accountId, this.sync(connector));
    });
    connector.on('chat', (chat) => this.saveChat(chat));
    connector.on('chatRemoved', (chatId) => this.removeChat(chatId));
    connector.on('messageUpdated', (msg) => {
      if (!this.store.updateMessage(msg)) return;
      const item = this.store.feedItem(msg.id);
      if (item) this.emit({ type: 'message-updated', item });
    });
    connector.on('messagesDeleted', (ids) => {
      const deleted = this.store.deleteMessages(ids);
      if (deleted.length) this.emit({ type: 'messages-deleted', ids: deleted });
    });
    connector.on('message', (msg) => {
      const isNew = this.store.insertMessage(msg);
      const item = this.store.feedItem(msg.id);
      if (item) this.emit({ type: 'message', item });
      if (isNew && msg.threadId) this.bumpThread(msg.threadId);
      // Connectors report the chat (with its new count) before the message;
      // the shown count only includes the message once it is stored.
      if (isNew && !msg.outgoing) this.emitChat(msg.chatId);
    });

    await connector.connect();
    await this.syncs.get(accountId);
  }

  private removeChat(chatId: string) {
    if (!this.store.getChat(chatId)) return;
    this.store.deleteChat(chatId);
    this.emit({ type: 'chat-removed', chatId });
  }

  /** Initial sync: chats plus their latest messages. */
  private async sync(connector: Connector) {
    try {
      const chats = await connector.listChats();
      for (const chat of chats) this.saveChat(chat);
      // listChats is the full list: anything else stored was left or deleted
      // while the app was closed.
      const live = new Set(chats.map((c) => c.id));
      for (const id of this.store.chatIds(connector.account.id)) if (!live.has(id)) this.removeChat(id);
      // Most recent chats first so the columns fill up quickly.
      // Some networks (Slack) don't say when a chat was last active; fall back
      // to what is stored so the busiest chats are refreshed first.
      const lastAt = (c: Chat) => c.lastMessageAt || this.store.getChat(c.id)?.lastMessageAt || 0;
      for (const chat of chats.sort((a, b) => lastAt(b) - lastAt(a)).slice(0, 60)) {
        for (const msg of await connector.getMessages(chat.id, { limit: 20 })) this.store.insertMessage(msg);
        this.emit({ type: 'chat', chat: this.store.getChat(chat.id) ?? chat });
      }
      this.emit({ type: 'synced', accountId: connector.account.id });
    } catch (e) {
      console.error(`sync failed for ${connector.account.id}`, e);
    }
  }

  submitLogin(accountId: string, value: string) {
    const connector = this.connectors.get(accountId);
    if (!connector?.submitLogin) throw new Error(`Account ${accountId} does not take a login`);
    connector.submitLogin(value);
  }

  restartLogin(accountId: string) {
    const connector = this.connectors.get(accountId);
    if (!connector?.restartLogin) throw new Error(`Account ${accountId} does not take a login`);
    connector.restartLogin();
  }

  private saveChat(chat: Chat) {
    this.store.upsertChat(chat);
    this.emit({ type: 'chat', chat: this.store.getChat(chat.id) ?? chat });
  }

  private emitChat(chatId: string) {
    const chat = this.store.getChat(chatId);
    if (chat) this.emit({ type: 'chat', chat });
  }

  accounts(): Account[] {
    return [...this.connectors.values()].map((c) => ({ ...c.account }));
  }

  private connectorFor(chatId: string): Connector {
    const chat = this.store.getChat(chatId);
    const connector = chat && this.connectors.get(chat.accountId);
    if (!connector) throw new Error(`No connector for chat ${chatId}`);
    return connector;
  }

  /** Loads older history from the network into the store when the local copy runs out. */
  /**
   * Latest page of a chat, refreshed from the network when it is opened (catches
   * up on messages missed while closed and refreshes stored copies). Falls back
   * to what is stored if the network is slow or fails.
   */
  async loadLatest(chatId: string, limit = 50) {
    const remote = this.connectorFor(chatId).getMessages(chatId, { limit });
    let expire = () => {};
    const timeout = new Promise<undefined>((r) => (expire = () => r(undefined)));
    const timer = setTimeout(() => expire(), 4000);
    try {
      const msgs = await Promise.race([remote, timeout]);
      for (const m of msgs ?? []) this.store.insertMessage(m);
    } catch (e) {
      console.error(`refresh of ${chatId} failed`, e);
    } finally {
      clearTimeout(timer);
    }
    remote.catch(() => {});
    return this.store.feed({ chatId }, { limit, topLevel: true });
  }

  async loadOlder(chatId: string, before: number, limit = 50) {
    const local = this.store.feed({ chatId }, { before, limit, topLevel: true });
    if (local.length >= limit) return local;
    const remote = await this.connectorFor(chatId).getMessages(chatId, { before, limit });
    for (const m of remote) this.store.insertMessage(m);
    return this.store.feed({ chatId }, { before, limit, topLevel: true });
  }

  async downloadMedia(messageId: string) {
    const item = this.store.feedItem(messageId);
    if (!item) return undefined;
    const connector = this.connectors.get(item.accountId);
    if (!connector?.downloadMedia) return undefined;
    return connector.downloadMedia(messageId, item.attachments[0]);
  }

  async send(chatId: string, text: string, threadId?: string) {
    // Some connectors also echo the sent message as a 'message' event; storage
    // is idempotent and the UI dedupes by id, so storing it here too is safe.
    const msg = await this.connectorFor(chatId).sendMessage(chatId, text, threadId ? { threadId } : undefined);
    const isNew = this.store.insertMessage(msg);
    const item = this.store.feedItem(msg.id);
    if (item) this.emit({ type: 'message', item });
    if (isNew && msg.threadId) this.bumpThread(msg.threadId);
    return item ?? msg;
  }

  async sendFile(chatId: string, file: OutgoingFile, opts: { caption?: string; threadId?: string } = {}) {
    const connector = this.connectorFor(chatId);
    if (!connector.sendFile) throw new Error('esta rede não aceita arquivos');
    const msg = await connector.sendFile(chatId, file, opts);
    if (!msg) return { ok: true };
    const isNew = this.store.insertMessage(msg);
    const item = this.store.feedItem(msg.id);
    if (item) this.emit({ type: 'message', item });
    if (isNew && msg.threadId) this.bumpThread(msg.threadId);
    return item ?? msg;
  }

  private bumpThread(parentId: string) {
    const parent = this.store.bumpReplyCount(parentId);
    if (parent) this.emit({ type: 'message-updated', item: parent });
  }

  /** A thread, refreshed from the network (falls back to what is stored). */
  async thread(parentId: string) {
    const chatId = parentId.slice(0, parentId.lastIndexOf('/'));
    const connector = this.connectorFor(chatId);
    if (connector.getReplies) {
      try {
        for (const m of await connector.getReplies(parentId)) this.store.insertMessage(m);
      } catch (e) {
        console.error(`thread ${parentId} failed`, e);
      }
    }
    return this.store.thread(parentId);
  }

  async avatar(accountId: string, id: string) {
    return this.connectors.get(accountId)?.getAvatar?.(id);
  }

  async people(accountId: string) {
    const c = this.connectors.get(accountId);
    return c?.listPeople ? c.listPeople() : [];
  }

  /**
   * Read here first, so the badge clears at once and stays cleared even if the
   * network still reports the old count for a while (or the call fails).
   */
  async markRead(chatId: string) {
    const connector = this.connectorFor(chatId);
    this.store.markChatRead(chatId);
    this.emitChat(chatId);
    await connector.markRead(chatId);
  }

  async shutdown() {
    await Promise.all([...this.connectors.values()].map((c) => c.disconnect()));
  }
}
