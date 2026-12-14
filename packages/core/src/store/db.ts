import { DatabaseSync } from 'node:sqlite';
import type { Chat, Column, ColumnFilter, FeedItem, Message } from '../model.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  unread INTEGER NOT NULL DEFAULT 0,
  last_message_at INTEGER NOT NULL DEFAULT 0,
  avatar_id TEXT,
  read_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  network TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  ts INTEGER NOT NULL,
  outgoing INTEGER NOT NULL DEFAULT 0,
  edited_at INTEGER,
  rich TEXT,
  author_id TEXT,
  thread_id TEXT,
  reply_count INTEGER
);
CREATE INDEX IF NOT EXISTS messages_ts ON messages(ts DESC);
CREATE INDEX IF NOT EXISTS messages_chat_ts ON messages(chat_id, ts DESC);
CREATE TABLE IF NOT EXISTS columns (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  data TEXT NOT NULL
);
`;

export const DEFAULT_COLUMNS: Column[] = [
  { id: 'recent', kind: 'feed', title: 'Recent', filter: {} },
  { id: 'unread', kind: 'unread', title: 'Unread', filter: {} },
  { id: 'dms', kind: 'feed', title: 'Direct messages', filter: { chatType: 'dm' } },
];

type Row = Record<string, unknown>;

/**
 * Unread count as shown: what the network last reported, but never more than
 * the incoming messages that arrived after the chat was read here. Networks
 * often report a count that predates our own "mark as read" (Slack's
 * conversations.info, WhatsApp's buffered chat updates, a resync after a
 * reconnect), which would otherwise bring the badge back.
 */
const UNREAD = `CASE WHEN c.read_at IS NULL OR c.unread = 0 THEN c.unread ELSE MIN(c.unread,
  (SELECT COUNT(*) FROM messages WHERE chat_id = c.id AND outgoing = 0 AND ts > c.read_at)) END`;

const toChat = (r: Row): Chat => ({
  id: r.id as string,
  accountId: r.account_id as string,
  network: r.network as Chat['network'],
  title: r.title as string,
  type: r.type as Chat['type'],
  unread: Number(r.eff_unread ?? r.unread),
  lastMessageAt: Number(r.last_message_at),
  ...(r.avatar_id ? { avatarId: r.avatar_id as string } : {}),
  ...(r.p_author != null ? { preview: { author: r.p_author as string, text: previewText(r), outgoing: Boolean(r.p_out) } } : {}),
});

const ATTACHMENT_LABEL: Record<string, string> = {
  image: '🖼️ Foto', video: '🎬 Vídeo', audio: '🎤 Áudio', sticker: 'Figurinha', file: '📎 Arquivo', other: '📎 Anexo',
};

/** A message's text for a one-line preview; a file-only message names its kind. */
function previewText(r: Row): string {
  const text = (r.p_text as string).replace(/\s+/g, ' ').trim().slice(0, 140);
  if (text) return text;
  const [att] = JSON.parse((r.p_att as string) || '[]') as { kind: string; name?: string }[];
  return att ? (att.kind === 'file' && att.name ? `📎 ${att.name}` : ATTACHMENT_LABEL[att.kind] ?? '📎 Anexo') : '';
}

const richJson = (m: Message) => (m.rich?.length ? JSON.stringify(m.rich) : null);

const toFeedItem = (r: Row): FeedItem => ({
  id: r.id as string,
  chatId: r.chat_id as string,
  accountId: r.account_id as string,
  network: r.network as Message['network'],
  author: r.author as string,
  text: r.text as string,
  attachments: JSON.parse(r.attachments as string),
  ts: Number(r.ts),
  outgoing: Boolean(r.outgoing),
  ...(r.edited_at ? { editedAt: Number(r.edited_at) } : {}),
  ...(r.rich ? { rich: JSON.parse(r.rich as string) } : {}),
  ...(r.author_id ? { authorId: r.author_id as string } : {}),
  ...(r.thread_id ? { threadId: r.thread_id as string } : {}),
  ...(r.reply_count ? { replyCount: Number(r.reply_count) } : {}),
  chatTitle: (r.chat_title as string) ?? '',
  chatType: (r.chat_type as FeedItem['chatType']) ?? 'dm',
});

export class Store {
  private db: DatabaseSync;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
    this.migrate();
  }

  /** Adds columns introduced after a database was first created. */
  private migrate() {
    const cols = (this.db.prepare('PRAGMA table_info(messages)').all() as Row[]).map((r) => r.name);
    if (!cols.includes('edited_at')) this.db.exec('ALTER TABLE messages ADD COLUMN edited_at INTEGER');
    if (!cols.includes('rich')) this.db.exec('ALTER TABLE messages ADD COLUMN rich TEXT');
    for (const col of ['author_id TEXT', 'thread_id TEXT', 'reply_count INTEGER']) {
      if (!cols.includes(col.split(' ')[0])) this.db.exec(`ALTER TABLE messages ADD COLUMN ${col}`);
    }
    const chatCols = (this.db.prepare('PRAGMA table_info(chats)').all() as Row[]).map((r) => r.name);
    if (!chatCols.includes('avatar_id')) this.db.exec('ALTER TABLE chats ADD COLUMN avatar_id TEXT');
    if (!chatCols.includes('read_at')) this.db.exec('ALTER TABLE chats ADD COLUMN read_at INTEGER');
    this.db.exec('CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, ts)');
  }

  upsertChat(c: Chat) {
    this.db
      .prepare(
        `INSERT INTO chats (id, account_id, network, title, type, unread, last_message_at, avatar_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, type = excluded.type,
           unread = excluded.unread, last_message_at = MAX(last_message_at, excluded.last_message_at),
           avatar_id = COALESCE(excluded.avatar_id, avatar_id)`,
      )
      .run(c.id, c.accountId, c.network, c.title, c.type, c.unread, c.lastMessageAt, c.avatarId ?? null);
  }

  /**
   * Marks a chat read here. Later counts from the network only count messages
   * newer than this (or than the newest stored one, if the clock is behind).
   */
  markChatRead(id: string, now = Date.now()) {
    this.db
      .prepare(
        `UPDATE chats SET unread = 0,
           read_at = MAX(?, COALESCE((SELECT MAX(ts) FROM messages WHERE chat_id = ?), 0)) WHERE id = ?`,
      )
      .run(now, id, id);
  }

  /**
   * Stores a message; a fresh copy from the network refreshes the stored one
   * (text, author, files). Returns true if it was not stored before.
   */
  insertMessage(m: Message): boolean {
    const isNew = !this.db.prepare('SELECT 1 FROM messages WHERE id = ?').get(m.id);
    this.db
      .prepare(
        `INSERT INTO messages (id, chat_id, account_id, network, author, text, attachments, ts, outgoing, edited_at, rich,
           author_id, thread_id, reply_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           author = excluded.author, text = excluded.text, attachments = excluded.attachments, rich = excluded.rich,
           edited_at = COALESCE(excluded.edited_at, messages.edited_at),
           author_id = COALESCE(excluded.author_id, messages.author_id),
           thread_id = COALESCE(excluded.thread_id, messages.thread_id),
           reply_count = COALESCE(excluded.reply_count, messages.reply_count)`,
      )
      .run(
        m.id, m.chatId, m.accountId, m.network, m.author, m.text, JSON.stringify(m.attachments), m.ts,
        m.outgoing ? 1 : 0, m.editedAt ?? null, richJson(m), m.authorId ?? null, m.threadId ?? null, m.replyCount ?? null,
      );
    return isNew;
  }

  /** One more reply on a thread's first message; returns it updated. */
  bumpReplyCount(parentId: string): FeedItem | undefined {
    const res = this.db.prepare('UPDATE messages SET reply_count = COALESCE(reply_count, 0) + 1 WHERE id = ?').run(parentId);
    return Number(res.changes) > 0 ? this.feedItem(parentId) : undefined;
  }

  /** A thread: its first message and the replies, oldest first. */
  thread(parentId: string): FeedItem[] {
    const rows = this.db
      .prepare(
        `SELECT m.*, c.title AS chat_title, c.type AS chat_type
         FROM messages m LEFT JOIN chats c ON c.id = m.chat_id
         WHERE m.id = ? OR m.thread_id = ? ORDER BY m.ts ASC`,
      )
      .all(parentId, parentId) as Row[];
    return rows.map(toFeedItem);
  }

  /** Applies an edit to a stored message; returns false if it is not stored. */
  updateMessage(m: Message): boolean {
    const res = this.db
      .prepare('UPDATE messages SET text = ?, attachments = ?, edited_at = ?, rich = ? WHERE id = ?')
      .run(m.text, JSON.stringify(m.attachments), m.editedAt ?? Date.now(), richJson(m), m.id);
    return Number(res.changes) > 0;
  }

  /** Deletes the given messages; returns the ids that actually existed. */
  deleteMessages(ids: string[]): string[] {
    const deleted: string[] = [];
    const del = this.db.prepare('DELETE FROM messages WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      for (const id of ids) if (Number(del.run(id).changes) > 0) deleted.push(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    return deleted;
  }

  /** Removes a chat and all its messages. */
  deleteChat(id: string) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM messages WHERE chat_id = ?').run(id);
      this.db.prepare('DELETE FROM chats WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Ids of an account's stored chats. */
  chatIds(accountId: string): string[] {
    return (this.db.prepare('SELECT id FROM chats WHERE account_id = ?').all(accountId) as { id: string }[]).map((r) => r.id);
  }

  getChat(id: string): Chat | undefined {
    const r = this.db.prepare(`SELECT c.*, ${UNREAD} AS eff_unread FROM chats c WHERE c.id = ?`).get(id) as Row | undefined;
    return r && toChat(r);
  }

  listChats(filter: ColumnFilter & { unreadOnly?: boolean; preview?: boolean } = {}): Chat[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.network) (where.push('c.network = ?'), args.push(filter.network));
    if (filter.chatType) (where.push('c.type = ?'), args.push(filter.chatType));
    if (filter.unreadOnly) where.push(`(${UNREAD}) > 0`);
    const preview = filter.preview
      ? `, m.author AS p_author, m.text AS p_text, m.outgoing AS p_out, m.attachments AS p_att FROM chats c
         LEFT JOIN messages m ON m.id = (
           SELECT id FROM messages WHERE chat_id = c.id AND thread_id IS NULL ORDER BY ts DESC LIMIT 1)`
      : ' FROM chats c';
    const sql = `SELECT c.*, ${UNREAD} AS eff_unread${preview} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.last_message_at DESC`;
    return (this.db.prepare(sql).all(...args) as Row[]).map(toChat);
  }

  /** Newest-first messages joined with their chat, matching a column filter. */
  feed(filter: ColumnFilter = {}, opts: { before?: number; limit?: number; topLevel?: boolean } = {}): FeedItem[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (filter.network) (where.push('m.network = ?'), args.push(filter.network));
    if (filter.chatType) (where.push('c.type = ?'), args.push(filter.chatType));
    if (filter.chatId) (where.push('m.chat_id = ?'), args.push(filter.chatId));
    if (opts.before !== undefined) (where.push('m.ts < ?'), args.push(opts.before));
    // A conversation view shows thread replies inside their thread, not inline.
    if (opts.topLevel) where.push('m.thread_id IS NULL');
    const sql = `SELECT m.*, c.title AS chat_title, c.type AS chat_type
      FROM messages m LEFT JOIN chats c ON c.id = m.chat_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY m.ts DESC LIMIT ?`;
    return (this.db.prepare(sql).all(...args, opts.limit ?? 50) as Row[]).map(toFeedItem);
  }

  feedItem(messageId: string): FeedItem | undefined {
    const r = this.db
      .prepare(
        `SELECT m.*, c.title AS chat_title, c.type AS chat_type
         FROM messages m LEFT JOIN chats c ON c.id = m.chat_id WHERE m.id = ?`,
      )
      .get(messageId) as Row | undefined;
    return r && toFeedItem(r);
  }

  getColumns(): Column[] {
    const rows = this.db.prepare('SELECT data FROM columns ORDER BY position').all() as Row[];
    return rows.length ? rows.map((r) => JSON.parse(r.data as string)) : DEFAULT_COLUMNS;
  }

  setColumns(columns: Column[]) {
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM columns');
      const ins = this.db.prepare('INSERT INTO columns (id, position, data) VALUES (?, ?, ?)');
      columns.forEach((c, i) => ins.run(c.id, i, JSON.stringify(c)));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  close() {
    this.db.close();
  }
}
