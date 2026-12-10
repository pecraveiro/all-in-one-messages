import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import type { Column, ColumnFilter } from './model.js';
import type { Hub } from './hub.js';
import type { Store } from './store/db.js';

const filterFromQuery = (q: Record<string, string | undefined>): ColumnFilter => ({
  network: q.network as ColumnFilter['network'],
  chatType: q.chatType as ColumnFilter['chatType'],
  chatId: q.chatId,
});

const SAFE_INLINE = /^(image\/(jpeg|png|gif|webp)|audio\/(ogg|mpeg|mp4|webm|aac)|video\/(mp4|webm))$/;

/** Files above this size are not proxied (they would be buffered in memory). */
const MAX_MEDIA_BYTES = 200 * 1024 * 1024;

/** Largest file the UI may upload (it is held in memory while it goes out). */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** Profile pictures (and the lack of one) are re-checked once a day. */
const AVATAR_TTL = 24 * 60 * 60 * 1000;

export interface ServerOptions {
  /** Where downloaded media is cached. Omit to disable the cache. */
  mediaDir?: string;
}

export async function createServer(hub: Hub, store: Store, opts: ServerOptions = {}) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });
  await app.register(websocket);

  // Only accept requests from this machine's UI. The server also binds to
  // 127.0.0.1, but this blocks other websites open in the browser from
  // calling it (they would send a foreign Origin header).
  const allowedOrigins = new Set(
    (process.env.ALLINONE_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(','),
  );
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.has(origin)) return reply.code(403).send({ error: 'forbidden origin' });
    // <img>/<audio> requests carry no Origin; browsers mark cross-site ones
    // with Sec-Fetch-Site, which keeps other pages from embedding your media.
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return reply.code(403).send({ error: 'cross-site request' });
  });

  app.get('/api/accounts', async () => hub.accounts());

  app.get<{ Params: { id: string } }>('/api/accounts/:id/people', async (req) => hub.people(req.params.id));

  app.post<{ Params: { id: string }; Body: { value?: string } }>('/api/accounts/:id/login', async (req, reply) => {
    const value = req.body?.value?.trim();
    if (!value) return reply.code(400).send({ error: 'value is required' });
    hub.submitLogin(req.params.id, value);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/accounts/:id/login/restart', async (req, reply) => {
    try {
      hub.restartLogin(req.params.id);
      return { ok: true };
    } catch (e) {
      return reply.code(409).send({ error: (e as Error).message });
    }
  });

  app.get<{ Querystring: Record<string, string | undefined> }>('/api/chats', async (req) =>
    store.listChats({ ...filterFromQuery(req.query), unreadOnly: req.query.unread === '1', preview: req.query.preview === '1' }),
  );

  app.get<{ Querystring: Record<string, string | undefined> }>('/api/feed', async (req) =>
    store.feed(filterFromQuery(req.query), {
      before: req.query.before ? Number(req.query.before) : undefined,
      limit: req.query.limit ? Math.min(Number(req.query.limit), 200) : 50,
    }),
  );

  app.get<{ Params: { id: string }; Querystring: { before?: string } }>('/api/chats/:id/messages', async (req) =>
    req.query.before ? hub.loadOlder(req.params.id, Number(req.query.before)) : hub.loadLatest(req.params.id),
  );

  app.post<{ Params: { id: string }; Body: { text?: string; threadId?: string } }>('/api/chats/:id/messages', async (req, reply) => {
    const text = req.body?.text?.trim();
    if (!text) return reply.code(400).send({ error: 'text is required' });
    const threadId = req.body?.threadId;
    if (threadId !== undefined && (typeof threadId !== 'string' || !threadId.startsWith(req.params.id + '/'))) {
      return reply.code(400).send({ error: 'threadId must be a message of this chat' });
    }
    return hub.send(req.params.id, text, threadId);
  });

  // Uploads arrive as the raw file body; name, type and caption go in the query.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_UPLOAD_BYTES }, (_req, body, done) =>
    done(null, body),
  );

  app.post<{
    Params: { id: string };
    Querystring: { name?: string; type?: string; caption?: string; threadId?: string };
  }>('/api/chats/:id/files', async (req, reply) => {
    const data = req.body as unknown;
    if (!Buffer.isBuffer(data) || !data.length) return reply.code(400).send({ error: 'send the file as application/octet-stream' });
    const name = (req.query.name ?? '').replace(/[\\/\u0000-\u001f]/g, '_').trim().slice(0, 200) || 'arquivo';
    const mime = /^[\w.+-]+\/[\w.+-]+$/.test(req.query.type ?? '') ? req.query.type! : 'application/octet-stream';
    const { threadId, caption } = req.query;
    if (threadId !== undefined && !threadId.startsWith(req.params.id + '/')) {
      return reply.code(400).send({ error: 'threadId must be a message of this chat' });
    }
    return hub.sendFile(req.params.id, { data, name, mime }, { caption, threadId });
  });

  app.get<{ Params: { id: string } }>('/api/messages/:id/thread', async (req) => hub.thread(req.params.id));

  app.get<{ Params: { accountId: string; id: string } }>('/api/avatars/:accountId/:id', async (req, reply) => {
    const { accountId, id } = req.params;
    const dir = opts.mediaDir ? join(opts.mediaDir, 'avatars') : undefined;
    const key = createHash('sha1').update(`${accountId}/${id}`).digest('hex');
    const path = dir && join(dir, key);
    let file: { data: Buffer; mime: string } | undefined;
    let known = false;
    if (path) {
      try {
        const meta = JSON.parse(await readFile(path + '.json', 'utf8')) as { mime?: string; at: number };
        if (Date.now() - meta.at < AVATAR_TTL) {
          known = true;
          if (meta.mime) file = { mime: meta.mime, data: await readFile(path) };
        }
      } catch {
        // Not cached yet.
      }
    }
    if (!known) {
      try {
        file = await hub.avatar(accountId, id);
      } catch (e) {
        // Not cached: a failure (network, rate limit) is not "has no picture".
        req.log.warn({ err: e, accountId }, 'avatar download failed');
        return reply.code(502).header('cache-control', 'no-store').send({ error: String((e as Error)?.message ?? e) });
      }
      if (file && !/^image\/(jpeg|png|gif|webp)$/.test(file.mime)) file = undefined;
      if (path) {
        // Remember misses too, so people without a picture are not asked for again and again.
        await mkdir(dir!, { recursive: true });
        if (file) await writeFile(path, file.data, { mode: 0o600 });
        await writeFile(path + '.json', JSON.stringify({ mime: file?.mime, at: Date.now() }), { mode: 0o600 });
      }
    }
    // "No picture" is a normal answer (the UI shows initials): 204 keeps it out of the browser's error console.
    if (!file) return reply.code(204).header('cache-control', 'private, max-age=3600').send();
    return reply
      .header('content-type', file.mime)
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(file.data);
  });

  app.post<{ Params: { id: string } }>('/api/chats/:id/read', async (req) => {
    await hub.markRead(req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/media/:id', async (req, reply) => {
    const item = store.feedItem(req.params.id);
    const att = item?.attachments[0];
    if (!item || !att) return reply.code(404).send({ error: 'no media' });
    if (att.size && att.size > MAX_MEDIA_BYTES) return reply.code(413).send({ error: 'arquivo grande demais; abra no app original' });

    const key = createHash('sha1').update(item.id).digest('hex');
    const cached = opts.mediaDir ? join(opts.mediaDir, key) : undefined;
    let file: { data: Buffer; mime: string; name?: string } | undefined;
    if (cached) {
      try {
        const meta = JSON.parse(await readFile(cached + '.json', 'utf8'));
        file = { ...meta, data: await readFile(cached) };
      } catch {
        // Not cached yet.
      }
    }
    if (!file) {
      file = await hub.downloadMedia(item.id);
      if (!file) return reply.code(404).send({ error: 'media unavailable' });
      if (cached) {
        await mkdir(opts.mediaDir!, { recursive: true });
        await writeFile(cached, file.data, { mode: 0o600 });
        await writeFile(cached + '.json', JSON.stringify({ mime: file.mime, name: file.name }), { mode: 0o600 });
      }
    }

    // Files come from other people: only plain image/audio/video types may
    // render inline (no SVG/HTML, which could run script on this origin).
    const safe = SAFE_INLINE.test(file.mime);
    const disposition = req.query.download || !safe ? 'attachment' : 'inline';
    const name = file.name ?? att.name;
    return reply
      .header('content-type', safe ? file.mime : 'application/octet-stream')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', name ? `${disposition}; filename*=UTF-8''${encodeURIComponent(name)}` : disposition)
      .send(file.data);
  });

  app.get('/api/columns', async () => store.getColumns());

  app.put<{ Body: Column[] }>('/api/columns', async (req, reply) => {
    if (!Array.isArray(req.body)) return reply.code(400).send({ error: 'expected an array of columns' });
    store.setColumns(req.body);
    return store.getColumns();
  });

  app.get('/ws', { websocket: true }, (socket) => {
    const unsubscribe = hub.subscribe((event) => socket.send(JSON.stringify(event)));
    socket.on('close', unsubscribe);
  });

  return app;
}
