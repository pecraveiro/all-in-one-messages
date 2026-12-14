import { EventEmitter } from 'node:events';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  Browsers,
  BufferJSON,
  DisconnectReason,
  downloadMediaMessage,
  isLidUser,
  jidNormalizedUser,
  makeWASocket,
  normalizeMessageContent,
  proto,
  useMultiFileAuthState,
  type AnyMessageContent,
  type Chat as WAChat,
  type ConnectionState,
  type Contact,
  type GroupMetadata,
  type SocketConfig,
  type WAMessage,
  type WAMessageKey,
  type WASocket,
} from 'baileys';
import { chatGlobalId, messageGlobalId, type Account, type Chat, type LoginPrompt, type Message, type Person } from '../model.js';
import type { Connector, ConnectorEvents, MediaFile, OutgoingFile } from './types.js';
import {
  attachmentOf,
  chatTypeOf,
  encodeWaMentions,
  isGroupJid,
  isIgnoredJid,
  mapWaMessage,
  phoneLabel,
  userOf,
} from './whatsapp-map.js';

export interface WhatsAppOptions {
  /** Folder for the session (auth keys) and the local message cache. Private to the user. */
  dir: string;
  name?: string;
  /** Tests pass a fake socket. */
  makeSocket?: typeof makeWASocket;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats (jid TEXT PRIMARY KEY, title TEXT, unread INTEGER NOT NULL DEFAULT 0, last_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS names (jid TEXT PRIMARY KEY, name TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS lids (lid TEXT PRIMARY KEY, pn TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS msgs (chat TEXT NOT NULL, id TEXT NOT NULL, ts INTEGER NOT NULL, from_me INTEGER NOT NULL, json TEXT NOT NULL,
  PRIMARY KEY (chat, id));
CREATE INDEX IF NOT EXISTS msgs_chat_ts ON msgs(chat, ts DESC);
`;

type Row = Record<string, unknown>;
type ILogger = SocketConfig['logger'];

/** Baileys is chatty; its logs are only shown with WA_DEBUG=1. */
const quietLogger = (): ILogger => {
  const debug = process.env.WA_DEBUG === '1';
  const log =
    (level: string) =>
    (obj: unknown, msg?: string) =>
      debug && console.log(`[whatsapp ${level}]`, msg ?? '', obj);
  const logger: ILogger = {
    level: debug ? 'debug' : 'warn',
    child: () => logger,
    trace: () => {},
    debug: debug ? log('debug') : () => {},
    info: debug ? log('info') : () => {},
    warn: log('warn'),
    error: log('error'),
  };
  return logger;
};

const statusCodeOf = (err: unknown) => (err as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;

/**
 * A WhatsApp account linked as a companion device (like WhatsApp Web) through
 * Baileys. Unofficial: WhatsApp does not offer an API for personal accounts.
 *
 * WhatsApp has no "list my chats" or "fetch history" call: the phone sends
 * recent history once, when the device is linked, and then only live updates.
 * So this connector keeps its own small database of chats, names and raw
 * messages (needed to download media, mark as read and answer retries).
 */
export class WhatsAppConnector implements Connector {
  readonly account: Account;
  private emitter = new EventEmitter();
  private sock?: WASocket;
  private db?: DatabaseSync;
  private groups = new Map<string, GroupMetadata>();
  private logger = quietLogger();
  private closing = false;
  private pairing = false;
  private retries = 0;
  private resyncTimer?: NodeJS.Timeout;
  private me?: string;

  constructor(private opts: WhatsAppOptions) {
    this.account = { id: `whatsapp:${opts.name ?? 'main'}`, network: 'whatsapp', label: 'WhatsApp', status: 'disconnected' };
  }

  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]) {
    this.emitter.on(event, listener);
  }

  private get authDir() {
    return join(this.opts.dir, 'auth');
  }

  async connect() {
    this.closing = false;
    mkdirSync(this.opts.dir, { recursive: true, mode: 0o700 });
    if (!this.db) {
      const file = join(this.opts.dir, 'whatsapp.db');
      this.db = new DatabaseSync(file);
      chmodSync(file, 0o600);
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec(SCHEMA);
      for (const r of this.db.prepare('SELECT c.jid, l.pn FROM chats c JOIN lids l ON l.lid = c.jid').all() as Row[]) {
        this.mergeChat(r.jid as string, r.pn as string);
      }
    }
    this.setStatus({ status: 'connecting' });
    await this.start();
  }

  private async start() {
    mkdirSync(this.authDir, { recursive: true, mode: 0o700 });
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const sock = (this.opts.makeSocket ?? makeWASocket)({
      auth: state,
      logger: this.logger,
      browser: Browsers.macOS('AllInOne'),
      // Stay "offline" so the phone keeps getting notifications.
      markOnlineOnConnect: false,
      syncFullHistory: false,
      getMessage: async (key) => this.raw(key.remoteJid ?? '', key.id ?? '')?.message ?? undefined,
      cachedGroupMetadata: async (jid) => this.groups.get(jid),
    });
    this.sock = sock;
    const live = (fn: () => unknown) => {
      // Events of a socket that was replaced (reconnect, logout) are ignored.
      if (this.sock === sock) Promise.resolve(fn()).catch((e) => this.logger.error(e, 'whatsapp event failed'));
    };
    sock.ev.on('creds.update', () => void saveCreds());
    sock.ev.on('connection.update', (u) => live(() => this.onConnection(u, sock)));
    sock.ev.on('messaging-history.set', (h) => live(() => this.onHistory(h)));
    sock.ev.on('messages.upsert', ({ messages, type }) =>
      live(async () => {
        for (const m of messages) await this.ingest(m, type === 'notify');
      }),
    );
    sock.ev.on('chats.upsert', (chats) => live(() => this.saveChats(chats, true)));
    sock.ev.on('chats.update', (chats) => live(() => this.saveChats(chats as WAChat[], true)));
    sock.ev.on('chats.delete', (jids) =>
      live(() => {
        for (const jid of jids) {
          this.db!.prepare('DELETE FROM chats WHERE jid = ?').run(jid);
          this.db!.prepare('DELETE FROM msgs WHERE chat = ?').run(jid);
          this.emitter.emit('chatRemoved', chatGlobalId(this.account.id, jid));
        }
      }),
    );
    sock.ev.on('contacts.upsert', (cs) => live(() => this.saveContacts(cs, true)));
    sock.ev.on('contacts.update', (cs) => live(() => this.saveContacts(cs as Contact[], true)));
    sock.ev.on('lid-mapping.update', (m) => live(() => this.saveLids([m])));
    sock.ev.on('groups.update', (gs) =>
      live(() => {
        for (const g of gs) {
          if (!g.id || !g.subject) continue;
          const known = this.groups.get(g.id);
          if (known) known.subject = g.subject;
          this.upsertChat(g.id, { title: g.subject }, true);
        }
      }),
    );
    sock.ev.on('group-participants.update', (u) =>
      live(() => {
        const me = this.me && userOf(this.me);
        const left = u.action === 'remove' && u.participants.some((p) => [p.id, p.phoneNumber].some((j) => j && userOf(j) === me));
        if (left) this.emitter.emit('chatRemoved', chatGlobalId(this.account.id, u.id));
      }),
    );
  }

  private async onConnection(u: Partial<ConnectionState>, sock: WASocket) {
    const { connection, lastDisconnect, qr } = u;
    if (qr && !this.pairing) this.ask({ step: 'qr', qr });

    if (connection === 'open') {
      this.retries = 0;
      this.pairing = false;
      this.me = sock.user?.id ? jidNormalizedUser(sock.user.id) : undefined;
      this.account.label = `WhatsApp (${sock.user?.name || (this.me ? phoneLabel(this.me) : 'conectado')})`;
      try {
        const groups = await sock.groupFetchAllParticipating();
        for (const g of Object.values(groups)) {
          this.groups.set(g.id, g);
          // Members come with both ids: learn who each LID is (names, mentions).
          this.saveLids(g.participants.filter((p) => isLidUser(p.id) && p.phoneNumber).map((p) => ({ lid: p.id, pn: p.phoneNumber! })));
          this.upsertChat(g.id, { title: g.subject }, false);
        }
      } catch (e) {
        this.logger.warn(e, 'could not list groups');
      }
      this.setStatus({ status: 'connected' });
      return;
    }

    if (connection !== 'close' || this.closing) return;
    const code = statusCodeOf(lastDisconnect?.error);
    if (code === DisconnectReason.loggedOut) {
      // Unlinked from the phone: start over with a fresh QR code.
      rmSync(this.authDir, { recursive: true, force: true });
      this.setStatus({ status: 'connecting' });
      await this.start();
    } else if (code === DisconnectReason.connectionReplaced) {
      this.setStatus({ status: 'error', error: 'Esta sessão foi aberta em outro lugar. Reinicie o app para reconectar.' });
    } else if (code === DisconnectReason.forbidden) {
      this.setStatus({ status: 'error', error: 'O WhatsApp recusou a conexão (403). Verifique a conta no celular.' });
    } else {
      // Dropped connection, expired QR, or the restart WhatsApp asks for right after linking.
      const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 1000 * 2 ** this.retries++);
      if (this.account.status === 'connected') this.setStatus({ status: 'connecting' });
      setTimeout(() => !this.closing && this.start().catch((e) => this.setStatus({ status: 'error', error: String(e?.message ?? e) })), delay);
    }
  }

  /** The QR step accepts a phone number instead, to link with a pairing code. */
  submitLogin(value: string) {
    const sock = this.sock;
    const phone = value.replace(/\D/g, '');
    if (!sock || this.account.login?.step !== 'qr') return;
    if (phone.length < 10) {
      this.ask({ step: 'qr', qr: this.account.login.qr, error: 'Número inválido. Use DDI + DDD + número, ex.: 5511999999999.' });
      return;
    }
    this.pairing = true;
    const qr = this.account.login.qr;
    sock
      .requestPairingCode(phone)
      .then((code) => this.ask({ step: 'pairing', code: code.match(/.{1,4}/g)?.join('-') ?? code, phone: `+${phone}` }))
      .catch((e) => {
        this.pairing = false;
        // WhatsApp refuses pairing codes for some accounts and clients ("bad-request"); the QR code always works.
        this.ask({ step: 'qr', qr, error: `O WhatsApp recusou o código de pareamento (${e?.message ?? e}). Use o QR code acima.` });
      });
  }

  /** Back from the pairing code to the QR code. */
  restartLogin() {
    if (this.account.login?.step !== 'pairing') throw new Error('Nada para reiniciar');
    this.pairing = false;
    const old = this.sock;
    this.sock = undefined;
    void old?.end(undefined);
    this.setStatus({ status: 'connecting' });
    void this.start();
  }

  private ask(prompt: LoginPrompt) {
    this.setStatus({ status: 'login', login: prompt });
  }

  async disconnect() {
    this.closing = true;
    clearTimeout(this.resyncTimer);
    const sock = this.sock;
    this.sock = undefined;
    await sock?.end(undefined).catch(() => {});
    this.db?.close();
    this.db = undefined;
    this.setStatus({ status: 'disconnected' });
  }

  // ---- local state ---------------------------------------------------------

  private lidCache?: Map<string, string>;
  private lidMap() {
    if (!this.lidCache) {
      this.lidCache = new Map();
      for (const r of this.db!.prepare('SELECT lid, pn FROM lids').all() as Row[]) this.lidCache.set(r.lid as string, r.pn as string);
    }
    return this.lidCache;
  }

  private saveLids(pairs: { lid: string; pn: string }[]) {
    const ins = this.db!.prepare('INSERT OR REPLACE INTO lids (lid, pn) VALUES (?, ?)');
    for (const { lid, pn } of pairs) {
      if (!lid || !pn) continue;
      const [l, p] = [jidNormalizedUser(lid), jidNormalizedUser(pn)];
      ins.run(l, p);
      this.lidMap().set(l, p);
      if (l !== p && this.hasChat(l)) this.mergeChat(l, p);
    }
  }

  /**
   * A chat first seen under someone's LID, before WhatsApp told us their
   * number: move it into the chat under the number so they show up once.
   */
  private mergeChat(lid: string, pn: string) {
    const db = this.db!;
    const old = db.prepare('SELECT * FROM chats WHERE jid = ?').get(lid) as Row;
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO chats (jid, title, unread, last_at) VALUES (?, NULL, ?, ?)
         ON CONFLICT(jid) DO UPDATE SET unread = MAX(unread, excluded.unread), last_at = MAX(last_at, excluded.last_at)`,
      ).run(pn, Number(old.unread), Number(old.last_at));
      db.prepare('UPDATE OR IGNORE msgs SET chat = ? WHERE chat = ?').run(pn, lid);
      db.prepare('DELETE FROM msgs WHERE chat = ?').run(lid);
      db.prepare('DELETE FROM chats WHERE jid = ?').run(lid);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    this.emitter.emit('chatRemoved', chatGlobalId(this.account.id, lid));
    const chat = this.chat(pn);
    if (chat) this.emitter.emit('chat', chat);
  }

  /**
   * One id per person: WhatsApp now addresses people by an anonymous LID as
   * well as by phone number; use the phone-number jid whenever it is known.
   */
  private canonSync(jid: string, alt?: string | null): string {
    const j = jidNormalizedUser(jid);
    if (!isLidUser(j)) return j;
    if (alt && !isLidUser(alt)) {
      this.saveLids([{ lid: j, pn: alt }]);
      return jidNormalizedUser(alt);
    }
    return this.lidMap().get(j) ?? j;
  }

  private async canon(jid: string, alt?: string | null): Promise<string> {
    const j = this.canonSync(jid, alt);
    if (!isLidUser(j) || !this.sock) return j;
    const pn = await this.sock.signalRepository.lidMapping.getPNForLID(j).catch(() => null);
    if (!pn) return j;
    this.saveLids([{ lid: j, pn }]);
    return jidNormalizedUser(pn);
  }

  private nameOf = (jid: string): string | undefined => {
    const j = this.canonSync(jid);
    if (this.me && j === this.me) return 'Você';
    if (isGroupJid(j)) return this.groups.get(j)?.subject ?? ((this.db!.prepare('SELECT title FROM chats WHERE jid = ?').get(j) as Row)?.title as string);
    const r = this.db!.prepare('SELECT name FROM names WHERE jid = ?').get(j) as Row | undefined;
    return r?.name as string | undefined;
  };

  private saveName(jid: string, name: string | null | undefined, saved: boolean) {
    if (!name?.trim()) return;
    // A name saved in the address book beats the one people set for themselves.
    this.db!.prepare(
      `INSERT INTO names (jid, name, saved) VALUES (?, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET name = CASE WHEN excluded.saved >= names.saved THEN excluded.name ELSE names.name END,
         saved = MAX(saved, excluded.saved)`,
    ).run(jid, name.trim(), saved ? 1 : 0);
  }

  private saveContacts(contacts: Contact[], live: boolean) {
    for (const c of contacts) {
      if (!c.id) continue;
      if (c.lid && c.phoneNumber) this.saveLids([{ lid: c.lid, pn: c.phoneNumber }]);
      const jid = this.canonSync(c.id, c.phoneNumber);
      this.saveName(jid, c.name, true);
      this.saveName(jid, c.notify ?? c.verifiedName, false);
      if (live && this.hasChat(jid)) this.upsertChat(jid, {}, true);
    }
  }

  private unreadOf(jid: string) {
    return Number((this.db!.prepare('SELECT unread FROM chats WHERE jid = ?').get(jid) as Row | undefined)?.unread ?? 0);
  }

  private hasChat(jid: string) {
    return Boolean(this.db!.prepare('SELECT 1 FROM chats WHERE jid = ?').get(jid));
  }

  private saveChats(chats: WAChat[], live: boolean) {
    for (const c of chats) {
      if (!c.id || isIgnoredJid(c.id)) continue;
      const jid = this.canonSync(c.id, (c as { pnJid?: string }).pnJid);
      const patch: { title?: string; unread?: number; lastAt?: number } = {};
      if (c.name && isGroupJid(jid)) patch.title = c.name;
      // History sync carries the real count. Live updates carry what Baileys
      // added up for the messages it just processed (offline ones included),
      // not the chat's total, so they only ever raise it; 0 is a read on
      // another device. (-1, "marked unread" elsewhere, is left alone.)
      if (c.unreadCount != null) {
        if (!live || c.unreadCount === 0) patch.unread = Math.max(0, c.unreadCount);
        else if (c.unreadCount > 0) patch.unread = Math.max(c.unreadCount, this.unreadOf(jid));
      }
      if (c.conversationTimestamp != null) patch.lastAt = Number(c.conversationTimestamp) * 1000;
      this.upsertChat(jid, patch, live);
    }
  }

  private upsertChat(jid: string, patch: { title?: string; unread?: number; lastAt?: number }, emit: boolean) {
    if (isIgnoredJid(jid)) return;
    this.db!.prepare(
      `INSERT INTO chats (jid, title, unread, last_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET title = COALESCE(excluded.title, title),
         unread = CASE WHEN ? THEN excluded.unread ELSE unread END, last_at = MAX(last_at, excluded.last_at)`,
    ).run(jid, patch.title ?? null, patch.unread ?? 0, patch.lastAt ?? 0, patch.unread != null ? 1 : 0);
    if (emit) {
      const chat = this.chat(jid);
      if (chat) this.emitter.emit('chat', chat);
    }
  }

  private chat(jid: string): Chat | undefined {
    const r = this.db!.prepare('SELECT * FROM chats WHERE jid = ?').get(jid) as Row | undefined;
    return r && this.toChat(r);
  }

  private toChat(r: Row): Chat {
    const jid = r.jid as string;
    const group = isGroupJid(jid);
    const title = group
      ? this.groups.get(jid)?.subject ?? (r.title as string) ?? 'Grupo'
      : jid === this.me
        ? 'Você (mensagens para si)'
        : this.nameOf(jid) ?? phoneLabel(jid);
    return {
      id: chatGlobalId(this.account.id, jid),
      accountId: this.account.id,
      network: 'whatsapp',
      title,
      type: chatTypeOf(jid),
      unread: Number(r.unread),
      lastMessageAt: Number(r.last_at),
      avatarId: jid,
    };
  }

  private storeRaw(chat: string, m: WAMessage) {
    this.db!.prepare('INSERT OR REPLACE INTO msgs (chat, id, ts, from_me, json) VALUES (?, ?, ?, ?, ?)').run(
      chat,
      m.key!.id!,
      Number(m.messageTimestamp ?? 0) * 1000,
      m.key!.fromMe ? 1 : 0,
      JSON.stringify(m, BufferJSON.replacer),
    );
  }

  private raw(chat: string, id: string): WAMessage | undefined {
    const r = this.db!.prepare('SELECT json FROM msgs WHERE chat = ? AND id = ?').get(this.canonSync(chat), id) as Row | undefined;
    return r && (JSON.parse(r.json as string, BufferJSON.reviver) as WAMessage);
  }

  private map(chat: string, m: WAMessage): Message | undefined {
    const sender = isGroupJid(chat) && m.key?.participant ? this.canonSync(m.key.participant, m.key.participantAlt) : undefined;
    return mapWaMessage(m, { accountId: this.account.id, chatJid: chat, senderJid: sender, nameOf: this.nameOf, canon: (j) => this.canonSync(j) });
  }

  // ---- incoming --------------------------------------------------------------

  /** Recent history the phone sends after linking (and in chunks after that). */
  private async onHistory(h: { chats: WAChat[]; contacts: Contact[]; messages: WAMessage[]; lidPnMappings?: { lid: string; pn: string }[] }) {
    if (h.lidPnMappings?.length) this.saveLids(h.lidPnMappings);
    this.saveContacts(h.contacts, false);
    this.saveChats(h.chats, false);
    for (const m of h.messages) await this.ingest(m, false, true);
    // Columns refetch once the chunks stop coming.
    clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => this.account.status === 'connected' && this.setStatus({ status: 'connected' }), 3000);
  }

  /**
   * Stores a message and tells the hub. `notify` marks messages arriving now
   * (they count as unread); history is stored without live events.
   */
  private async ingest(m: WAMessage, notify: boolean, history = false) {
    const remote = m.key?.remoteJid;
    if (!remote || !m.key?.id || isIgnoredJid(remote) || !m.message) return;
    const chat = await this.canon(remote, m.key.remoteJidAlt);
    if (isGroupJid(chat) && m.key.participant) {
      const sender = await this.canon(m.key.participant, m.key.participantAlt);
      if (!m.key.fromMe && m.pushName) this.saveName(sender, m.pushName, false);
    } else if (!m.key.fromMe && m.pushName) {
      this.saveName(chat, m.pushName, false);
    }

    const content = normalizeMessageContent(m.message);
    const pm = content?.protocolMessage;
    if (pm) {
      const target = pm.key?.id;
      if (!target || history) return;
      if (pm.type === proto.Message.ProtocolMessage.Type.REVOKE) {
        this.db!.prepare('DELETE FROM msgs WHERE chat = ? AND id = ?').run(chat, target);
        this.emitter.emit('messagesDeleted', [messageGlobalId(chatGlobalId(this.account.id, chat), target)]);
      } else if (pm.type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT && pm.editedMessage) {
        const original = this.raw(chat, target);
        if (!original) return;
        const edited: WAMessage = { ...original, message: pm.editedMessage };
        this.storeRaw(chat, edited);
        const msg = this.map(chat, edited);
        if (msg) this.emitter.emit('messageUpdated', { ...msg, editedAt: Number(m.messageTimestamp ?? 0) * 1000 || Date.now() });
      }
      return;
    }

    const msg = this.map(chat, m);
    if (!msg) return;
    this.storeRaw(chat, m);
    const known = this.hasChat(chat);
    if (!known && isGroupJid(chat) && this.sock) {
      const meta = await this.sock.groupMetadata(chat).catch(() => undefined);
      if (meta) this.groups.set(chat, meta);
    }
    const unread = notify && !msg.outgoing ? Number((this.db!.prepare('SELECT unread FROM chats WHERE jid = ?').get(chat) as Row)?.unread ?? 0) + 1 : undefined;
    this.upsertChat(chat, { lastAt: msg.ts, ...(unread !== undefined ? { unread } : {}), ...(msg.outgoing ? { unread: 0 } : {}) }, !history);
    if (!history) this.emitter.emit('message', msg);
  }

  // ---- Connector API ---------------------------------------------------------

  private nativeId(chatId: string) {
    const prefix = `${this.account.id}/`;
    if (!chatId.startsWith(prefix)) throw new Error(`Chat ${chatId} is not from ${this.account.id}`);
    return chatId.slice(prefix.length);
  }

  private get socket() {
    if (!this.sock || this.account.status !== 'connected') throw new Error('WhatsApp não está conectado');
    return this.sock;
  }

  async listChats(): Promise<Chat[]> {
    const rows = this.db!.prepare('SELECT * FROM chats ORDER BY last_at DESC').all() as Row[];
    return rows.filter((r) => !isIgnoredJid(r.jid as string)).map((r) => this.toChat(r));
  }

  /** From the local cache: WhatsApp offers no way to page through history on demand. */
  async getMessages(chatId: string, opts: { before?: number; limit?: number } = {}): Promise<Message[]> {
    const jid = this.nativeId(chatId);
    const rows = this.db!.prepare('SELECT json FROM msgs WHERE chat = ? AND ts < ? ORDER BY ts DESC LIMIT ?').all(
      jid,
      opts.before ?? Number.MAX_SAFE_INTEGER,
      opts.limit ?? 50,
    ) as Row[];
    return rows
      .map((r) => this.map(jid, JSON.parse(r.json as string, BufferJSON.reviver) as WAMessage))
      .filter((m): m is Message => Boolean(m));
  }

  private async afterSend(jid: string, sent: WAMessage | undefined): Promise<Message> {
    if (!sent) throw new Error('O WhatsApp não confirmou o envio');
    this.storeRaw(jid, sent);
    const msg = this.map(jid, sent);
    if (!msg) throw new Error('Mensagem enviada, mas não pôde ser exibida');
    this.upsertChat(jid, { lastAt: msg.ts, unread: 0 }, true);
    return msg;
  }

  async sendMessage(chatId: string, text: string): Promise<Message> {
    const jid = this.nativeId(chatId);
    const { text: body, mentions } = encodeWaMentions(text, isGroupJid(jid) ? await this.groupPeople(jid) : []);
    return this.afterSend(jid, await this.socket.sendMessage(jid, { text: body, ...(mentions.length ? { mentions } : {}) }));
  }

  async sendFile(chatId: string, file: OutgoingFile, opts: { caption?: string } = {}): Promise<Message> {
    const jid = this.nativeId(chatId);
    const caption = opts.caption?.trim() || undefined;
    const { mime, data, name } = file;
    let content: AnyMessageContent;
    if (/^image\/(jpeg|png|webp)$/.test(mime) && data.length <= 16 * 1024 * 1024) content = { image: data, caption, mimetype: mime };
    else if (/^video\/mp4$/.test(mime) && data.length <= 64 * 1024 * 1024) content = { video: data, caption, mimetype: mime };
    else if (/^audio\//.test(mime) && !caption) content = { audio: data, mimetype: mime };
    else content = { document: data, mimetype: mime, fileName: name, caption };
    return this.afterSend(jid, await this.socket.sendMessage(jid, content));
  }

  async markRead(chatId: string) {
    const jid = this.nativeId(chatId);
    const rows = this.db!.prepare('SELECT json FROM msgs WHERE chat = ? AND from_me = 0 ORDER BY ts DESC LIMIT 20').all(jid) as Row[];
    const keys = rows.map((r) => (JSON.parse(r.json as string, BufferJSON.reviver) as WAMessage).key as WAMessageKey);
    if (keys.length && this.sock) await this.sock.readMessages(keys);
    this.upsertChat(jid, { unread: 0 }, true);
  }

  async downloadMedia(messageId: string): Promise<MediaFile | undefined> {
    const chatId = messageId.slice(0, messageId.lastIndexOf('/'));
    const id = messageId.slice(messageId.lastIndexOf('/') + 1);
    const m = this.raw(this.nativeId(chatId), id);
    const content = m && normalizeMessageContent(m.message);
    const att = content && attachmentOf(content);
    if (!m || !att) return undefined;
    const sock = this.socket;
    const data = await downloadMediaMessage(m, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage, logger: this.logger });
    return { data, mime: att.mime ?? 'application/octet-stream', name: att.name };
  }

  /** Profile picture of a person or group (by jid), from WhatsApp's CDN. */
  async getAvatar(id: string): Promise<MediaFile | undefined> {
    if (!/^[\w.-]+@(s\.whatsapp\.net|g\.us|lid)$/.test(id)) return undefined;
    let url: string | undefined;
    try {
      url = await this.socket.profilePictureUrl(id, 'preview', 10_000);
    } catch (e) {
      // No picture, or hidden by the person's privacy settings.
      const code = statusCodeOf(e);
      if (code === 404 || code === 401 || code === 403 || /item-not-found|not-authorized/.test(String((e as Error)?.message))) return undefined;
      throw e;
    }
    if (!url || !/^https:\/\/[^/]+\.whatsapp\.net\//.test(url)) return undefined;
    const res = await fetch(url);
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`avatar ${res.status}`);
    return { data: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type')?.split(';')[0] ?? 'image/jpeg' };
  }

  /** Everyone with a known name: saved contacts and people seen in groups. */
  async listPeople(): Promise<Person[]> {
    const rows = this.db!.prepare(`SELECT jid, name FROM names WHERE jid LIKE '%@s.whatsapp.net' OR jid LIKE '%@lid' ORDER BY saved DESC, name`).all() as Row[];
    return rows.map((r) => ({ id: r.jid as string, handle: userOf(r.jid as string), name: r.name as string }));
  }

  /** A group's members, with names where known, to turn "@Name" into a mention. */
  private async groupPeople(jid: string): Promise<Person[]> {
    let meta = this.groups.get(jid);
    if (!meta && this.sock) {
      meta = await this.sock.groupMetadata(jid).catch(() => undefined);
      if (meta) this.groups.set(jid, meta);
    }
    return (meta?.participants ?? []).map((p) => {
      const pn = p.phoneNumber ?? (isLidUser(p.id) ? undefined : p.id);
      const id = pn ? jidNormalizedUser(pn) : p.id;
      return { id: p.id, handle: userOf(id), name: this.nameOf(id) ?? this.nameOf(p.id) ?? userOf(id) };
    });
  }

  private setStatus(patch: Partial<Account>) {
    Object.assign(this.account, { error: undefined, login: undefined }, patch);
    this.emitter.emit('status', { ...this.account });
  }
}
