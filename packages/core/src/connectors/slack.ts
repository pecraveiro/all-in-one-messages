import { EventEmitter } from 'node:events';
import { LogLevel, SocketModeClient } from '@slack/socket-mode';
import { WebClient } from '@slack/web-api';
import type { Account, Attachment, Chat, Message, Person } from '../model.js';
import type { Connector, ConnectorEvents, MediaFile, OutgoingFile } from './types.js';
import {
  encodeMentions,
  mapConversation,
  mapSlackMessage,
  mentionedUsers,
  usersIn,
  msToTs,
  tsToMs,
  type SlackConversation,
  type SlackMessage,
} from './slack-map.js';

export interface SlackOptions {
  /** User OAuth token (xoxp-): reads and writes as the user. */
  userToken: string;
  /** App-level token (xapp-) with connections:write, for Socket Mode events. */
  appToken: string;
  name?: string;
  /** Injected in tests. */
  web?: WebClient;
  socket?: SocketModeClient;
}

/** Hosts we send the user token to when downloading files. */
const FILE_HOST = /^https:\/\/([a-z0-9-]+\.)*slack\.com\//;
/** Where Slack serves profile pictures (public URLs, fetched without the token). */
const AVATAR_HOST = /^https:\/\/(([a-z0-9-]+\.)*slack-edge\.com|secure\.gravatar\.com)\//;

interface SlackEvent extends Partial<SlackMessage> {
  type: string;
  channel?: string;
  hidden?: boolean;
  message?: SlackMessage;
  deleted_ts?: string;
}

/**
 * Slack as the user: Web API with the user token for history and sending,
 * Socket Mode with the app token for live message, edit and delete events.
 */
export class SlackConnector implements Connector {
  readonly account: Account;
  private emitter = new EventEmitter();
  private web: WebClient;
  private socket: SocketModeClient;
  private me?: string;
  private names = new Map<string, string>();
  /** Profile picture URL per user id, filled with the names. */
  private avatars = new Map<string, string>();
  private chats = new Map<string, Chat>();
  /** conversations.mark needs *:write scopes the app may not have; stop trying after missing_scope. */
  private canMark = true;
  /** Workspace members, for mentions; refreshed every few minutes. */
  private people?: { at: number; list: Promise<Person[]> };

  constructor(private opts: SlackOptions) {
    this.account = { id: `slack:${opts.name ?? 'main'}`, network: 'slack', label: 'Slack', status: 'disconnected' };
    this.web = opts.web ?? new WebClient(opts.userToken, { logLevel: LogLevel.ERROR });
    this.socket = opts.socket ?? new SocketModeClient({ appToken: opts.appToken, logLevel: LogLevel.ERROR });
  }

  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]) {
    this.emitter.on(event, listener);
  }

  async connect() {
    this.setStatus({ status: 'connecting' });
    try {
      const auth = await this.web.auth.test();
      this.me = auth.user_id;
      this.account.label = `Slack (${auth.team ?? 'workspace'})`;
      this.socket.on('message', async ({ event, ack }: { event: SlackEvent; ack: () => Promise<void> }) => {
        await ack();
        await this.onEvent(event).catch((e) => console.error('slack event failed', e));
      });
      await this.socket.start();
      this.setStatus({ status: 'connected' });
    } catch (e) {
      const err = e as { data?: { error?: string }; message?: string };
      this.setStatus({ status: 'error', error: err.data?.error ?? err.message ?? String(e) });
    }
  }

  async disconnect() {
    await this.socket.disconnect().catch(() => {});
    this.setStatus({ status: 'disconnected' });
  }

  async listChats() {
    const convs: (SlackConversation & { is_user_deleted?: boolean })[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.web.users.conversations({
        types: 'im,mpim,private_channel,public_channel',
        exclude_archived: true,
        limit: 200,
        cursor,
      });
      convs.push(...((page.channels ?? []) as SlackConversation[]));
      cursor = page.response_metadata?.next_cursor || undefined;
    } while (cursor);

    const live = convs.filter((c) => !c.is_user_deleted);
    await this.resolveNames(live.flatMap((c) => (c.is_im && c.user ? [c.user] : [])));
    // Slack does not say which conversations are active; DMs first so the
    // initial sync (limited to the first chats) covers the personal ones.
    const rank = (c: SlackConversation) => (c.is_im ? 0 : c.is_mpim ? 1 : 2);
    const chats = live.sort((a, b) => rank(a) - rank(b)).map((c) => mapConversation(this.account.id, c, this.nameOf));
    for (const chat of chats) this.chats.set(chat.id, chat);
    return chats;
  }

  async getMessages(chatId: string, opts: { before?: number; limit?: number } = {}) {
    const channel = this.nativeId(chatId);
    const res = await this.web.conversations.history({
      channel,
      limit: opts.limit ?? 50,
      latest: opts.before ? msToTs(opts.before) : undefined,
    });
    const raw = (res.messages ?? []) as SlackMessage[];
    raw.push(...(await this.threadReplies(channel, raw)));
    await this.resolveNames(raw.flatMap(usersIn));
    const msgs = raw.map((m) => mapSlackMessage(this.account.id, channel, m, this.me, this.nameOf)).sort((a, b) => b.ts - a.ts);

    // First page: refresh the chat's position and unread count.
    if (!opts.before) await this.refreshChat(chatId, channel, msgs);
    return msgs;
  }

  async getReplies(messageId: string): Promise<Message[]> {
    const cut = messageId.lastIndexOf('/');
    const channel = this.nativeId(messageId.slice(0, cut));
    const ts = messageId.slice(cut + 1);
    const raw: SlackMessage[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.web.conversations.replies({ channel, ts, limit: 200, cursor });
      raw.push(...((page.messages ?? []) as SlackMessage[]));
      cursor = page.response_metadata?.next_cursor || undefined;
    } while (cursor && raw.length < 1000);
    await this.resolveNames(raw.flatMap(usersIn));
    return raw.map((m) => mapSlackMessage(this.account.id, channel, m, this.me, this.nameOf));
  }

  async getAvatar(userId: string): Promise<MediaFile | undefined> {
    if (!/^[UWB][A-Z0-9]+$/.test(userId)) return undefined;
    if (!this.avatars.has(userId)) {
      this.names.delete(userId);
      await this.resolveNames([userId]);
    }
    const url = this.avatars.get(userId);
    if (!url || !AVATAR_HOST.test(url)) return undefined;
    const res = await fetch(url);
    const mime = res.headers.get('content-type') ?? '';
    if (!res.ok || !mime.startsWith('image/')) return undefined;
    return { data: Buffer.from(await res.arrayBuffer()), mime: mime.split(';')[0] };
  }

  /**
   * conversations.history leaves out thread replies (e.g. a bot answering in a
   * thread); fetch them for the most recent threads on the page.
   */
  private async threadReplies(channel: string, page: SlackMessage[]): Promise<SlackMessage[]> {
    const threads = page.filter((m) => m.reply_count && m.thread_ts === m.ts).slice(0, 5);
    const replies: SlackMessage[] = [];
    for (const parent of threads) {
      try {
        const res = await this.web.conversations.replies({ channel, ts: parent.ts, limit: 50 });
        for (const m of (res.messages ?? []) as SlackMessage[]) if (m.ts !== parent.ts) replies.push(m);
      } catch {
        // Replies are a bonus; the page is still useful without them.
      }
    }
    return replies;
  }

  private async refreshChat(chatId: string, channel: string, newestFirst: Message[]) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    if (newestFirst[0]) chat.lastMessageAt = Math.max(chat.lastMessageAt, newestFirst[0].ts);
    try {
      const info = await this.web.conversations.info({ channel });
      const ch = info.channel as { last_read?: string; unread_count_display?: number; unread_count?: number } | undefined;
      const lastRead = ch?.last_read;
      // Slack's own count covers the whole history, not just the page we fetched.
      const count = ch?.unread_count_display ?? ch?.unread_count;
      if (typeof count === 'number') {
        chat.unread = count;
      } else if (lastRead) {
        const readUpTo = tsToMs(lastRead);
        chat.unread = newestFirst.filter((m) => !m.outgoing && m.ts > readUpTo).length;
      }
    } catch {
      // Unread counts are best effort.
    }
    this.emitter.emit('chat', { ...chat });
  }

  async sendMessage(chatId: string, text: string, opts: { threadId?: string } = {}): Promise<Message> {
    const channel = this.nativeId(chatId);
    const encoded = encodeMentions(text, await this.listPeople().catch(() => []));
    const thread_ts = opts.threadId?.slice(opts.threadId.lastIndexOf('/') + 1);
    const res = await this.web.chat.postMessage({ channel, text: encoded, link_names: true, ...(thread_ts ? { thread_ts } : {}) });
    const sent = (res.message ?? { ts: res.ts!, user: this.me, text: encoded }) as SlackMessage;
    await this.resolveNames(mentionedUsers(sent.text));
    const msg = mapSlackMessage(this.account.id, channel, { ...sent, user: sent.user ?? this.me }, this.me, this.nameOf);
    this.touch(chatId, msg.ts);
    return msg;
  }

  /**
   * Uploads a file into the conversation (needs the files:write scope). The
   * message is shared asynchronously by Slack and arrives as an event.
   */
  async sendFile(chatId: string, file: OutgoingFile, opts: { caption?: string; threadId?: string } = {}): Promise<undefined> {
    const channel_id = this.nativeId(chatId);
    const caption = opts.caption?.trim();
    const thread_ts = opts.threadId?.slice(opts.threadId.lastIndexOf('/') + 1);
    try {
      const initial_comment = caption ? encodeMentions(caption, await this.listPeople().catch(() => [])) : undefined;
      const base = { channel_id, file: file.data, filename: file.name, ...(initial_comment ? { initial_comment } : {}) };
      await this.web.filesUploadV2(thread_ts ? { ...base, thread_ts } : base);
    } catch (e) {
      if ((e as { data?: { error?: string } }).data?.error === 'missing_scope') {
        throw new Error('O token do Slack não tem a permissão files:write. Adicione-a em User Token Scopes, reinstale o app e atualize o SLACK_USER_TOKEN.');
      }
      throw e;
    }
    return undefined;
  }

  listPeople(): Promise<Person[]> {
    if (!this.people || Date.now() - this.people.at > 10 * 60_000) {
      const list = this.loadPeople();
      this.people = { at: Date.now(), list };
      list.catch(() => (this.people = undefined));
    }
    return this.people.list;
  }

  private async loadPeople(): Promise<Person[]> {
    const people: Person[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.web.users.list({ limit: 200, cursor });
      for (const u of page.members ?? []) {
        if (!u.id || !u.name || u.deleted) continue;
        const name = u.profile?.display_name || u.profile?.real_name || u.real_name || u.name;
        people.push({ id: u.id, handle: u.name, name, ...(u.is_bot || u.id === 'USLACKBOT' ? { bot: true } : {}) });
        this.names.set(u.id, name);
        const pic = u.profile?.image_72 ?? u.profile?.image_48;
        if (pic) this.avatars.set(u.id, pic);
      }
      cursor = page.response_metadata?.next_cursor || undefined;
    } while (cursor);
    return people;
  }

  async markRead(chatId: string) {
    const chat = this.chats.get(chatId);
    if (chat) {
      chat.unread = 0;
      this.emitter.emit('chat', { ...chat });
    }
    if (!this.canMark || !chat) return;
    try {
      const ts = msToTs(chat.lastMessageAt || Date.now());
      await this.web.conversations.mark({ channel: this.nativeId(chatId), ts });
    } catch (e) {
      // Without channels:write/im:write/... scopes the read state stays local.
      if ((e as { data?: { error?: string } }).data?.error === 'missing_scope') this.canMark = false;
    }
  }

  async downloadMedia(_messageId: string, attachment?: Attachment): Promise<MediaFile | undefined> {
    const url = attachment?.ref;
    if (!url || !FILE_HOST.test(url)) return undefined;
    const res = await fetch(url, { headers: { authorization: `Bearer ${this.opts.userToken}` } });
    const type = res.headers.get('content-type') ?? '';
    // A sign-in page instead of the file means the token lacks access.
    if (!res.ok || type.startsWith('text/html')) return undefined;
    return {
      data: Buffer.from(await res.arrayBuffer()),
      mime: attachment.mime ?? (type || 'application/octet-stream'),
      name: attachment.name,
    };
  }

  /** Socket Mode message events: new messages, edits and deletions. */
  async onEvent(event: SlackEvent) {
    if (event.type !== 'message' || !event.channel) return;
    const channel = event.channel;
    const chatId = `${this.account.id}/${channel}`;

    if (event.subtype === 'message_changed' && event.message) {
      const m = event.message;
      await this.resolveNames(usersIn(m));
      this.emitter.emit('messageUpdated', mapSlackMessage(this.account.id, channel, m, this.me, this.nameOf));
      return;
    }
    if (event.subtype === 'message_deleted' && event.deleted_ts) {
      this.emitter.emit('messagesDeleted', [`${chatId}/${event.deleted_ts}`]);
      return;
    }
    // Other hidden subtypes (e.g. message_replied) only update thread metadata.
    if (event.hidden || !event.ts) return;

    if (!this.chats.has(chatId)) await this.learnChat(channel);
    const m = event as SlackMessage;
    await this.resolveNames(usersIn(m));
    const msg = mapSlackMessage(this.account.id, channel, m, this.me, this.nameOf);
    const chat = this.chats.get(chatId);
    // Thread replies don't make the channel unread in Slack either.
    if (chat && !msg.outgoing && !msg.threadId) chat.unread += 1;
    this.touch(chatId, msg.ts);
    this.emitter.emit('message', msg);
  }

  private async learnChat(channel: string) {
    try {
      const info = await this.web.conversations.info({ channel });
      const conv = info.channel as SlackConversation | undefined;
      if (!conv) return;
      if (conv.is_im && conv.user) await this.resolveNames([conv.user]);
      const chat = mapConversation(this.account.id, conv, this.nameOf);
      this.chats.set(chat.id, chat);
    } catch {
      // Unknown conversation: the message is still stored, under an untitled chat.
    }
  }

  private touch(chatId: string, ts: number) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    chat.lastMessageAt = Math.max(chat.lastMessageAt, ts);
    this.emitter.emit('chat', { ...chat });
  }

  private nameOf = (id: string) => this.names.get(id) ?? this.chats.get(`${this.account.id}/${id}`)?.title;

  private async resolveNames(ids: string[]) {
    for (const id of new Set(ids)) {
      if (this.names.has(id)) continue;
      try {
        const { user } = await this.web.users.info({ user: id });
        const p = user?.profile;
        this.names.set(id, p?.display_name || p?.real_name || user?.real_name || user?.name || id);
        const pic = p?.image_72 ?? p?.image_48;
        if (pic) this.avatars.set(id, pic);
      } catch {
        this.names.set(id, id);
      }
    }
  }

  private nativeId(chatId: string) {
    const prefix = `${this.account.id}/`;
    if (!chatId.startsWith(prefix)) throw new Error(`Chat ${chatId} is not from ${this.account.id}`);
    return chatId.slice(prefix.length);
  }

  private setStatus(patch: Partial<Account>) {
    Object.assign(this.account, { error: undefined, login: undefined }, patch);
    this.emitter.emit('status', { ...this.account });
  }
}
