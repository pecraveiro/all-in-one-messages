import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { Api, TelegramClient, utils } from 'telegram';
import { NewMessage, Raw, type NewMessageEvent } from 'telegram/events/index.js';
import { LogLevel } from 'telegram/extensions/Logger.js';
import { StringSession } from 'telegram/sessions/index.js';
import type { Account, Chat, LoginPrompt, Message } from '../model.js';
import { CustomFile } from 'telegram/client/uploads.js';
import type { Connector, ConnectorEvents, MediaFile, OutgoingFile } from './types.js';
import { entityName, mapAttachments, mapDialog, mapMessage, type TgMessageLike } from './telegram-map.js';

type Entity = Api.User | Api.Chat | Api.Channel;

export interface TelegramOptions {
  apiId: number;
  apiHash: string;
  /** File holding the StringSession. Moves to the OS keychain in the desktop phase. */
  sessionFile: string;
  /** Stable account name; one Telegram account per name. */
  name?: string;
}

/**
 * Telegram user account over MTProto (GramJS). Login is interactive: the
 * connector publishes a LoginPrompt in its account status and waits for
 * submitLogin() with the phone, the code and, if enabled, the 2FA password.
 */
export class TelegramConnector implements Connector {
  readonly account: Account;
  private emitter = new EventEmitter();
  private client?: TelegramClient;
  private entities = new Map<string, Entity>();
  private chats = new Map<string, Chat>();
  private pendingAnswer?: (value: string) => void;
  private pendingReject?: (err: unknown) => void;
  private phone?: string;
  private lastError?: string;

  constructor(private opts: TelegramOptions) {
    this.account = { id: `telegram:${opts.name ?? 'main'}`, network: 'telegram', label: 'Telegram', status: 'disconnected' };
  }

  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]) {
    this.emitter.on(event, listener);
  }

  async connect() {
    this.setStatus({ status: 'connecting' });
    const client = new TelegramClient(new StringSession(this.readSession()), this.opts.apiId, this.opts.apiHash, {
      connectionRetries: 5,
    });
    client.setLogLevel(LogLevel.ERROR);
    this.client = client;

    try {
      await client.connect();
      if (await client.checkAuthorization()) {
        await this.onAuthorized();
      } else {
        // Runs in the background until the user answers every prompt.
        this.login().catch((e) => this.setStatus({ status: 'error', error: String(e?.message ?? e) }));
      }
    } catch (e) {
      this.setStatus({ status: 'error', error: String((e as Error)?.message ?? e) });
    }
  }

  submitLogin(value: string) {
    const answer = this.pendingAnswer;
    this.pendingAnswer = this.pendingReject = undefined;
    this.lastError = undefined;
    answer?.(value.trim());
  }

  restartLogin() {
    if (this.account.login?.step !== 'code') throw new Error('O número só pode ser editado na etapa do código');
    const reject = this.pendingReject;
    this.pendingAnswer = this.pendingReject = undefined;
    this.lastError = undefined;
    // GramJS treats this error from the phoneCode callback as "go back to the phone step".
    reject?.(Object.assign(new Error('RESTART_AUTH'), { errorMessage: 'RESTART_AUTH' }));
  }

  private async login() {
    await this.client!.start({
      phoneNumber: async () => (this.phone = await this.ask({ step: 'phone' })),
      phoneCode: () => this.ask({ step: 'code', phone: this.phone }),
      password: (hint) => this.ask({ step: 'password', hint }),
      onError: async (err) => {
        // Returning false makes GramJS ask the same step again; the prompt shows the error.
        this.lastError = humanizeError(err);
        return false;
      },
    });
    await this.onAuthorized();
  }

  private ask(prompt: LoginPrompt): Promise<string> {
    this.setStatus({ status: 'login', login: { ...prompt, error: this.lastError } });
    return new Promise((resolve, reject) => {
      this.pendingAnswer = resolve;
      this.pendingReject = reject;
    });
  }

  private async onAuthorized() {
    const client = this.client!;
    this.writeSession(String(client.session.save()));
    const me = (await client.getMe()) as Api.User;
    this.account.label = `Telegram (${entityName(me)})`;
    client.addEventHandler((e: NewMessageEvent) => this.onNewMessage(e).catch(() => {}), new NewMessage({}));
    client.addEventHandler((u: Api.TypeUpdate) => this.onRawUpdate(u), new Raw({}));
    this.setStatus({ status: 'connected' });
  }

  async disconnect() {
    await this.client?.destroy();
    this.setStatus({ status: 'disconnected' });
  }

  async listChats() {
    // Every dialog, not just the latest: the hub drops stored chats missing here.
    const dialogs = await this.client!.getDialogs({});
    const chats: Chat[] = [];
    for (const d of dialogs) {
      if (!d.id || !d.entity) continue;
      const chat = mapDialog(this.account.id, d);
      this.entities.set(String(d.id), d.entity as Entity);
      this.chats.set(chat.id, chat);
      chats.push(chat);
    }
    return chats;
  }

  async getMessages(chatId: string, opts: { before?: number; limit?: number } = {}) {
    const native = this.nativeId(chatId);
    const msgs = await this.client!.getMessages(this.entity(native), {
      limit: opts.limit ?? 50,
      offsetDate: opts.before ? Math.floor(opts.before / 1000) : undefined,
    });
    return msgs.map((m) => mapMessage(this.account.id, m as unknown as TgMessageLike, native));
  }

  async sendMessage(chatId: string, text: string): Promise<Message> {
    const native = this.nativeId(chatId);
    const sent = await this.client!.sendMessage(this.entity(native), { message: text });
    const msg = mapMessage(this.account.id, sent as unknown as TgMessageLike, native);
    this.touchChat(chatId, msg);
    return msg;
  }

  /** Sends a file; images go as photos, everything else as a document. */
  async sendFile(chatId: string, file: OutgoingFile, opts: { caption?: string } = {}): Promise<Message> {
    const native = this.nativeId(chatId);
    const photo = /^image\/(jpeg|png|webp)$/.test(file.mime) && file.data.length <= 10 * 1024 * 1024;
    const sent = await this.client!.sendFile(this.entity(native), {
      file: new CustomFile(file.name, file.data.length, '', file.data),
      caption: opts.caption?.trim() || undefined,
      forceDocument: !photo,
      workers: 4,
    });
    const msg = mapMessage(this.account.id, sent as unknown as TgMessageLike, native);
    this.touchChat(chatId, msg);
    return msg;
  }

  /** Small profile photo of a user, group or channel (by peer id). */
  async getAvatar(id: string): Promise<MediaFile | undefined> {
    if (!/^-?\d+$/.test(id) || !this.client) return undefined;
    const entity = this.entities.get(id) ?? (await this.client.getEntity(id).catch(() => undefined));
    if (!entity || !('photo' in entity) || !entity.photo || entity.photo.className.endsWith('Empty')) return undefined;
    const data = await this.client.downloadProfilePhoto(entity, { isBig: false });
    if (!data || typeof data === 'string' || !data.length) return undefined;
    return { data: Buffer.from(data), mime: 'image/jpeg' };
  }

  async markRead(chatId: string) {
    const native = this.nativeId(chatId);
    await this.client!.markAsRead(this.entity(native));
    const chat = this.chats.get(chatId);
    if (chat) {
      chat.unread = 0;
      this.emitter.emit('chat', { ...chat });
    }
  }

  private async onNewMessage(event: NewMessageEvent) {
    const m = event.message;
    const native = String(m.chatId);
    const chatId = `${this.account.id}/${native}`;
    if (!this.chats.has(chatId)) await this.learnChat(native, m);
    if (!m.out && !m.sender) await m.getSender();

    const msg = mapMessage(this.account.id, m as unknown as TgMessageLike, native);
    const chat = this.chats.get(chatId);
    if (chat && !msg.outgoing) chat.unread += 1;
    this.touchChat(chatId, msg);
    this.emitter.emit('message', msg);
  }

  /** Read receipts from other devices, edits and deletions. */
  private onRawUpdate(u: Api.TypeUpdate) {
    if (u instanceof Api.UpdateChannel) {
      void this.checkChannel(u.channelId);
    } else if (u instanceof Api.UpdateReadHistoryInbox) {
      this.setUnread(utils.getPeerId(u.peer), u.stillUnreadCount);
    } else if (u instanceof Api.UpdateReadChannelInbox) {
      this.setUnread(utils.getPeerId(new Api.PeerChannel({ channelId: u.channelId })), u.stillUnreadCount);
    } else if (u instanceof Api.UpdateEditMessage || u instanceof Api.UpdateEditChannelMessage) {
      if (u.message instanceof Api.Message) {
        const native = utils.getPeerId(u.message.peerId);
        this.emitter.emit('messageUpdated', mapMessage(this.account.id, u.message as unknown as TgMessageLike, native));
      }
    } else if (u instanceof Api.UpdateDeleteChannelMessages) {
      const native = utils.getPeerId(new Api.PeerChannel({ channelId: u.channelId }));
      this.emitter.emit('messagesDeleted', u.messages.map((id) => `${this.account.id}/${native}/${id}`));
    } else if (u instanceof Api.UpdateDeleteMessages) {
      // Private chats and basic groups share one message-id sequence per
      // account, and Telegram does not say which chat it was: try every
      // non-channel chat; the store ignores ids it does not have.
      const ids: string[] = [];
      for (const [native, entity] of this.entities) {
        if (entity instanceof Api.Channel) continue;
        for (const id of u.messages) ids.push(`${this.account.id}/${native}/${id}`);
      }
      this.emitter.emit('messagesDeleted', ids);
    }
  }

  /** Telegram sends UpdateChannel when we join or leave a channel/supergroup. */
  private async checkChannel(channelId: Api.long) {
    const native = utils.getPeerId(new Api.PeerChannel({ channelId }));
    const chatId = `${this.account.id}/${native}`;
    if (!this.chats.has(chatId)) return;
    let gone: boolean;
    try {
      const entity = await this.client!.getEntity(new Api.PeerChannel({ channelId }));
      gone = entity instanceof Api.ChannelForbidden || (entity instanceof Api.Channel && Boolean(entity.left));
    } catch {
      gone = true; // CHANNEL_PRIVATE: no longer a member.
    }
    if (!gone) return;
    this.chats.delete(chatId);
    this.entities.delete(native);
    this.emitter.emit('chatRemoved', chatId);
  }

  private setUnread(native: string, unread: number) {
    const chat = this.chats.get(`${this.account.id}/${native}`);
    if (!chat || chat.unread === unread) return;
    chat.unread = unread;
    this.emitter.emit('chat', { ...chat });
  }

  async downloadMedia(messageId: string): Promise<MediaFile | undefined> {
    const cut = messageId.lastIndexOf('/');
    const native = this.nativeId(messageId.slice(0, cut));
    const [msg] = await this.client!.getMessages(this.entity(native), { ids: [Number(messageId.slice(cut + 1))] });
    if (!msg?.media) return undefined;
    const data = await this.client!.downloadMedia(msg, {});
    if (!data || typeof data === 'string') return undefined;
    const att = mapAttachments(msg as unknown as TgMessageLike)[0];
    return { data: Buffer.from(data), mime: att?.mime ?? 'application/octet-stream', name: att?.name };
  }

  /** First message from a chat that was not in the initial dialog list. */
  private async learnChat(native: string, m: Api.Message) {
    const entity = (await m.getChat()) as Entity | undefined;
    if (!entity) return;
    this.entities.set(native, entity);
    const type = entity instanceof Api.User ? 'dm' : entity instanceof Api.Channel && !entity.megagroup ? 'channel' : 'group';
    const chat: Chat = {
      id: `${this.account.id}/${native}`,
      accountId: this.account.id,
      network: 'telegram',
      title: entityName(entity as never),
      type,
      unread: 0,
      lastMessageAt: 0,
    };
    this.chats.set(chat.id, chat);
  }

  private touchChat(chatId: string, msg: Message) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    chat.lastMessageAt = Math.max(chat.lastMessageAt, msg.ts);
    this.emitter.emit('chat', { ...chat });
  }

  private nativeId(chatId: string) {
    const prefix = `${this.account.id}/`;
    if (!chatId.startsWith(prefix)) throw new Error(`Chat ${chatId} is not from ${this.account.id}`);
    return chatId.slice(prefix.length);
  }

  private entity(native: string) {
    const e = this.entities.get(native);
    if (!e) throw new Error(`Unknown Telegram chat ${native}; reload the chat list`);
    return e;
  }

  private readSession() {
    try {
      return readFileSync(this.opts.sessionFile, 'utf8').trim();
    } catch {
      return '';
    }
  }

  private writeSession(value: string) {
    writeFileSync(this.opts.sessionFile, value, { mode: 0o600 });
  }

  private setStatus(patch: Partial<Account>) {
    Object.assign(this.account, { error: undefined, login: undefined }, patch);
    this.emitter.emit('status', { ...this.account });
  }
}

function humanizeError(err: Error): string {
  const msg = err?.message ?? String(err);
  if (msg.includes('PHONE_CODE_INVALID')) return 'Código inválido.';
  if (msg.includes('PHONE_CODE_EXPIRED')) return 'Código expirado. Peça um novo.';
  if (msg.includes('PASSWORD_HASH_INVALID')) return 'Senha incorreta.';
  if (msg.includes('PHONE_NUMBER_INVALID')) return 'Número inválido. Use o formato +5511999999999.';
  if (msg.includes('FLOOD')) return 'Muitas tentativas. Aguarde alguns minutos.';
  return msg;
}
