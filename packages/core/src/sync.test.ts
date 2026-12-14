import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { Connector, ConnectorEvents, MediaFile, OutgoingFile } from './connectors/types.js';
import { Hub } from './hub.js';
import type { Account, Chat, Message, ServerEvent } from './model.js';
import { createServer } from './server.js';
import { Store } from './store/db.js';

/** Minimal connector the tests drive by hand. */
class FakeConnector implements Connector {
  readonly account: Account = { id: 'fake:1', network: 'telegram', label: 'Fake', status: 'disconnected' };
  emitter = new EventEmitter();
  downloads = 0;
  media: MediaFile = { data: Buffer.from('img'), mime: 'image/png', name: 'a.png' };
  chat: Chat = { id: 'fake:1/c', accountId: 'fake:1', network: 'telegram', title: 'C', type: 'dm', unread: 2, lastMessageAt: 1 };
  msgs: Message[] = [msg('1', 'oi'), msg('2', 'foto', [{ kind: 'image', mime: 'image/png' }])];

  on<E extends keyof ConnectorEvents>(e: E, l: ConnectorEvents[E]) {
    this.emitter.on(e, l);
  }
  async connect() {
    this.account.status = 'connected';
    this.emitter.emit('status', { ...this.account });
  }
  async disconnect() {}
  async listChats() {
    return [this.chat];
  }
  async getMessages() {
    return this.msgs;
  }
  async sendMessage(): Promise<Message> {
    throw new Error('unused');
  }
  async markRead() {}
  sentFiles: { file: OutgoingFile; opts?: { caption?: string; threadId?: string } }[] = [];
  async sendFile(chatId: string, file: OutgoingFile, opts?: { caption?: string; threadId?: string }) {
    this.sentFiles.push({ file, opts });
    return { ...msg('9', opts?.caption ?? '', [{ kind: 'file', mime: file.mime, name: file.name }]), chatId };
  }
  async downloadMedia() {
    this.downloads++;
    return this.media;
  }
  avatarCalls = 0;
  avatarFile?: MediaFile = { data: Buffer.from('face'), mime: 'image/jpeg' };
  async getAvatar() {
    this.avatarCalls++;
    return this.avatarFile;
  }
}

const msg = (id: string, text: string, attachments: Message['attachments'] = []): Message => ({
  id: `fake:1/c/${id}`,
  chatId: 'fake:1/c',
  accountId: 'fake:1',
  network: 'telegram',
  author: 'Ana',
  text,
  attachments,
  ts: Number(id),
  outgoing: false,
});

describe('live sync: reads, edits, deletes', () => {
  let store: Store;
  let hub: Hub;
  let fake: FakeConnector;
  let events: ServerEvent[];

  const setup = async () => {
    store = new Store();
    hub = new Hub(store);
    fake = new FakeConnector();
    await hub.add(fake);
    events = [];
    hub.subscribe((e) => events.push(e));
  };
  afterEach(() => store.close());

  it('applies an edit, keeping author and timestamp', async () => {
    await setup();
    fake.emitter.emit('messageUpdated', { ...msg('1', 'oi, editado'), author: 'ignored', ts: 999, editedAt: 5000 });
    const item = store.feedItem('fake:1/c/1')!;
    expect(item).toMatchObject({ text: 'oi, editado', author: 'Ana', ts: 1, editedAt: 5000 });
    expect(events).toContainEqual({ type: 'message-updated', item });
  });

  it('ignores edits of messages that were never stored', async () => {
    await setup();
    fake.emitter.emit('messageUpdated', msg('77', 'x'));
    expect(events).toEqual([]);
  });

  it('deletes only stored messages and broadcasts those', async () => {
    await setup();
    fake.emitter.emit('messagesDeleted', ['fake:1/c/1', 'fake:1/other/1', 'fake:1/c/404']);
    expect(store.feedItem('fake:1/c/1')).toBeUndefined();
    expect(store.feedItem('fake:1/c/2')).toBeDefined();
    expect(events).toEqual([{ type: 'messages-deleted', ids: ['fake:1/c/1'] }]);
  });

  it('updates unread counts read on another device', async () => {
    await setup();
    fake.emitter.emit('chat', { ...fake.chat, unread: 0 });
    expect(store.getChat('fake:1/c')!.unread).toBe(0);
    expect(events.some((e) => e.type === 'chat' && e.chat.unread === 0)).toBe(true);
  });
  it('keeps a chat read here when the network reports a stale count', async () => {
    await setup();
    await hub.markRead('fake:1/c');
    expect(store.getChat('fake:1/c')!.unread).toBe(0);
    // e.g. Slack's conversations.info or a resync answering before the read lands.
    fake.emitter.emit('chat', { ...fake.chat, unread: 5 });
    expect(store.getChat('fake:1/c')!.unread).toBe(0);
    expect(store.listChats({ unreadOnly: true })).toHaveLength(0);

    // A message that arrives after the read does count.
    fake.emitter.emit('chat', { ...fake.chat, unread: 6 });
    fake.emitter.emit('message', { ...msg('3', 'nova'), ts: Date.now() + 1000 });
    expect(store.getChat('fake:1/c')!.unread).toBe(1);
    expect(events.at(-1)).toMatchObject({ type: 'chat', chat: { unread: 1 } });
  });

  it('drops a chat the user left, with its messages', async () => {
    await setup();
    fake.emitter.emit('chatRemoved', 'fake:1/c');
    expect(store.getChat('fake:1/c')).toBeUndefined();
    expect(store.feedItem('fake:1/c/1')).toBeUndefined();
    expect(events).toEqual([{ type: 'chat-removed', chatId: 'fake:1/c' }]);
  });

  it('on resync, prunes stored chats the network no longer lists', async () => {
    await setup();
    const other = { ...fake.chat, id: 'fake:2/x', accountId: 'fake:2' };
    store.upsertChat(other);
    // Left while the app was closed: listChats no longer returns it.
    fake.chat = { ...fake.chat, id: 'fake:1/d' };
    fake.msgs = [];
    await fake.connect();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getChat('fake:1/c')).toBeUndefined();
    expect(store.getChat('fake:1/d')).toBeDefined();
    expect(store.getChat('fake:2/x')).toBeDefined(); // other accounts untouched
    expect(events).toContainEqual({ type: 'chat-removed', chatId: 'fake:1/c' });
  });
});

describe('threads', () => {
  it('keeps replies out of the conversation, counts them and serves the thread', async () => {
    const store = new Store();
    const hub = new Hub(store);
    const fake = new FakeConnector();
    await hub.add(fake);
    const events: ServerEvent[] = [];
    hub.subscribe((e) => events.push(e));

    fake.emitter.emit('message', { ...msg('5', 'resposta'), threadId: 'fake:1/c/1' });
    fake.emitter.emit('message', { ...msg('5', 'resposta'), threadId: 'fake:1/c/1' }); // echo: counted once
    expect(store.feedItem('fake:1/c/1')!.replyCount).toBe(1);
    expect(events).toContainEqual({ type: 'message-updated', item: store.feedItem('fake:1/c/1') });

    expect((await hub.loadLatest('fake:1/c')).map((m) => m.id)).not.toContain('fake:1/c/5');
    expect(store.feed({ chatId: 'fake:1/c' }).map((m) => m.id)).toContain('fake:1/c/5'); // columns still see it
    expect((await hub.thread('fake:1/c/1')).map((m) => m.text)).toEqual(['oi', 'resposta']);
    store.close();
  });
});

describe('store migration', () => {
  it('adds edited_at to a database created before it existed', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'allinone-db-')), 'old.db');
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, account_id TEXT NOT NULL,
      network TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL, attachments TEXT NOT NULL DEFAULT '[]',
      ts INTEGER NOT NULL, outgoing INTEGER NOT NULL DEFAULT 0)`);
    old.close();

    const store = new Store(file);
    store.insertMessage(msg('1', 'a'));
    expect(store.updateMessage({ ...msg('1', 'b'), editedAt: 7 })).toBe(true);
    expect(store.feedItem('fake:1/c/1')).toMatchObject({ text: 'b', editedAt: 7 });
    store.close();
  });
});

describe('GET /api/avatars/:accountId/:id', () => {
  const setup = async () => {
    const store = new Store();
    const hub = new Hub(store);
    const fake = new FakeConnector();
    await hub.add(fake);
    const app = await createServer(hub, store, { mediaDir: mkdtempSync(join(tmpdir(), 'allinone-av-')) });
    const get = (id: string) => app.inject({ method: 'GET', url: `/api/avatars/fake%3A1/${id}` });
    return { fake, app, get };
  };

  it('serves and caches pictures, and remembers people without one', async () => {
    const { fake, app, get } = await setup();
    const res = await get('U1');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    await get('U1');
    expect(fake.avatarCalls).toBe(1);

    fake.avatarFile = undefined;
    expect((await get('U2')).statusCode).toBe(204);
    expect((await get('U2')).statusCode).toBe(204);
    expect(fake.avatarCalls).toBe(2);
    await app.close();
  });

  it('refuses non-image pictures', async () => {
    const { fake, app, get } = await setup();
    fake.avatarFile = { data: Buffer.from('<svg onload=alert(1)>'), mime: 'image/svg+xml' };
    expect((await get('U3')).statusCode).toBe(204);
    await app.close();
  });
});

describe('Store.listChats with previews', () => {
  it('shows the latest top-level message, naming files without text', () => {
    const store = new Store();
    const chat: Chat = { id: 'fake:1/c', accountId: 'fake:1', network: 'telegram', title: 'C', type: 'dm', unread: 0, lastMessageAt: 3 };
    store.upsertChat(chat);
    store.upsertChat({ ...chat, id: 'fake:1/empty', lastMessageAt: 1 });
    expect(store.listChats()[0].preview).toBeUndefined();
    store.insertMessage({ ...msg('1', 'oi\n  tudo bem'), ts: 1 });
    store.insertMessage({ ...msg('2', '', [{ kind: 'file', name: 'nota.pdf' }]), ts: 2 });
    store.insertMessage({ ...msg('3', 'na thread'), ts: 3, threadId: 'fake:1/c/2' });
    const [c, empty] = store.listChats({ preview: true });
    expect(c.preview).toEqual({ author: 'Ana', text: '📎 nota.pdf', outgoing: false });
    expect(empty.preview).toBeUndefined();
    store.insertMessage({ ...msg('4', 'oi\n  tudo bem'), ts: 4 });
    expect(store.listChats({ preview: true, network: 'telegram' })[0].preview?.text).toBe('oi tudo bem');
    store.close();
  });
});

describe('POST /api/chats/:id/files', () => {
  it('sends the raw body as a file with its name, type and caption', async () => {
    const store = new Store();
    const hub = new Hub(store);
    const fake = new FakeConnector();
    await hub.add(fake);
    const app = await createServer(hub, store);
    const post = (qs: string, body: Buffer | string, type = 'application/octet-stream') =>
      app.inject({ method: 'POST', url: `/api/chats/fake%3A1%2Fc/files?${qs}`, headers: { 'content-type': type }, payload: body });

    const res = await post('name=..%2Fnota.pdf&type=application%2Fpdf&caption=segue', Buffer.from('%PDF'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: 'fake:1/c/9', text: 'segue' });
    expect(fake.sentFiles[0].file).toMatchObject({ name: '.._nota.pdf', mime: 'application/pdf' });
    expect(fake.sentFiles[0].file.data.toString()).toBe('%PDF');
    expect(store.feedItem('fake:1/c/9')).toBeDefined();

    expect((await post('name=a&type=<script>', 'x')).statusCode).toBe(200);
    expect(fake.sentFiles[1].file.mime).toBe('application/octet-stream');
    expect((await post('name=a&threadId=other%2Fchat%2F1', 'x')).statusCode).toBe(400);
    expect((await post('name=a', '')).statusCode).toBe(400);
    await app.close();
  });
});

describe('GET /api/media/:id', () => {
  const setup = async () => {
    const store = new Store();
    const hub = new Hub(store);
    const fake = new FakeConnector();
    await hub.add(fake);
    const mediaDir = mkdtempSync(join(tmpdir(), 'allinone-media-'));
    const app = await createServer(hub, store, { mediaDir });
    const get = (id: string, headers: Record<string, string> = {}, qs = '') =>
      app.inject({ method: 'GET', url: `/api/media/${encodeURIComponent(id)}${qs}`, headers });
    return { store, fake, app, get, mediaDir };
  };

  it('serves a safe image inline and caches it on disk', async () => {
    const { fake, get, mediaDir, app } = await setup();
    const res = await get('fake:1/c/2');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toMatch(/^inline/);
    expect(res.body).toBe('img');

    await get('fake:1/c/2');
    expect(fake.downloads).toBe(1);
    expect(readdirSync(mediaDir)).toHaveLength(2);
    await app.close();
  });

  it('never renders HTML or SVG inline', async () => {
    for (const mime of ['text/html', 'image/svg+xml']) {
      const { fake, get, app } = await setup();
      fake.media = { data: Buffer.from('<script>alert(1)</script>'), mime, name: 'x' };
      const res = await get('fake:1/c/2');
      expect(res.headers['content-type']).toBe('application/octet-stream');
      expect(res.headers['content-disposition']).toMatch(/^attachment/);
      expect(res.headers['content-security-policy']).toContain('sandbox');
      await app.close();
    }
  });

  it('forces a download with ?download=1', async () => {
    const { get, app } = await setup();
    const res = await get('fake:1/c/2', {}, '?download=1');
    expect(res.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''a.png`);
    await app.close();
  });

  it('refuses cross-site requests and messages without media', async () => {
    const { get, app } = await setup();
    expect((await get('fake:1/c/2', { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await get('fake:1/c/2', { 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    expect((await get('fake:1/c/1')).statusCode).toBe(404);
    await app.close();
  });

  it('refuses files too large to proxy', async () => {
    const { store, get, app } = await setup();
    store.insertMessage(msg('3', '', [{ kind: 'video', mime: 'video/mp4', size: 500 * 1024 * 1024 }]));
    expect((await get('fake:1/c/3')).statusCode).toBe(413);
    await app.close();
  });
});
