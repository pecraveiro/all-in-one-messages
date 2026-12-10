import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { WAMessage } from 'baileys';
import type { Account, Chat, Message } from '../model.js';
import { WhatsAppConnector } from './whatsapp.js';

const ANA = '5511911112222@s.whatsapp.net';
const ANA_LID = '123456789012345@lid';
const GROUP = '1203@g.us';

function fakeWhatsApp() {
  const ev = new EventEmitter();
  let sent = 0;
  const sock = {
    ev,
    user: { id: '5511900000000:3@s.whatsapp.net', name: 'Pedro' },
    signalRepository: { lidMapping: { getPNForLID: vi.fn(async () => null) } },
    groupFetchAllParticipating: vi.fn(async () => ({ [GROUP]: { id: GROUP, subject: 'Equipe', participants: [{ id: ANA_LID, phoneNumber: ANA }] } })),
    groupMetadata: vi.fn(async () => undefined),
    sendMessage: vi.fn(async (jid: string, content: { text?: string; mentions?: string[] }) => ({
      key: { remoteJid: jid, id: `OUT${++sent}`, fromMe: true },
      message: { extendedTextMessage: { text: content.text ?? '', contextInfo: { mentionedJid: content.mentions } } },
      messageTimestamp: 1700000100,
    })),
    readMessages: vi.fn(async () => {}),
    end: vi.fn(async () => {}),
  };
  const c = new WhatsAppConnector({ dir: mkdtempSync(join(tmpdir(), 'allinone-wa-')), makeSocket: (() => sock) as never });
  const seen = { status: [] as Account[], chats: [] as Chat[], messages: [] as Message[], updated: [] as Message[], deleted: [] as string[][] };
  c.on('status', (a) => seen.status.push(a));
  c.on('chat', (x) => seen.chats.push(x));
  c.on('message', (m) => seen.messages.push(m));
  c.on('messageUpdated', (m) => seen.updated.push(m));
  c.on('messagesDeleted', (ids) => seen.deleted.push(ids));
  const flush = () => new Promise((r) => setTimeout(r, 10));
  return { c, sock, ev, seen, flush };
}

const msg = (id: string, text: string, key: Partial<WAMessage['key']> = {}, extra: Partial<WAMessage> = {}): WAMessage =>
  ({ key: { remoteJid: ANA, id, fromMe: false, ...key }, message: { conversation: text }, messageTimestamp: 1700000000, ...extra }) as WAMessage;

describe('WhatsAppConnector', () => {
  it('asks for a QR code, then connects and lists groups', async () => {
    const { c, ev, seen, flush } = fakeWhatsApp();
    await c.connect();
    ev.emit('connection.update', { qr: 'QR-1' });
    await flush();
    expect(c.account).toMatchObject({ status: 'login', login: { step: 'qr', qr: 'QR-1' } });

    ev.emit('connection.update', { connection: 'open' });
    await flush();
    expect(c.account).toMatchObject({ status: 'connected', label: 'WhatsApp (Pedro)' });
    expect(await c.listChats()).toEqual([expect.objectContaining({ id: `whatsapp:main/${GROUP}`, title: 'Equipe', type: 'group' })]);
    expect(seen.status.at(-1)?.status).toBe('connected');
    // Group members teach who each LID is: a DM by LID lands in the chat under the number.
    ev.emit('messages.upsert', { type: 'notify', messages: [msg('D1', 'oi', { remoteJid: ANA_LID })] });
    await flush();
    expect(seen.messages.at(-1)?.chatId).toBe(`whatsapp:main/${ANA}`);
    await c.disconnect();
  });

  it('stores history quietly, then shows live messages with one id per person', async () => {
    const { c, ev, seen, flush } = fakeWhatsApp();
    await c.connect();
    ev.emit('connection.update', { connection: 'open' });
    await flush();

    // History: contacts, a chat and a message, addressed by LID with a known phone number.
    ev.emit('messaging-history.set', {
      chats: [{ id: ANA_LID, unreadCount: 1, conversationTimestamp: 1700000000 }],
      contacts: [{ id: ANA, name: 'Ana' }],
      messages: [msg('H1', 'antiga', { remoteJid: ANA_LID })],
      lidPnMappings: [{ lid: ANA_LID, pn: ANA }],
    });
    await flush();
    expect(seen.messages).toEqual([]);
    const chats = await c.listChats();
    expect(chats.find((x) => x.type === 'dm')).toMatchObject({ id: `whatsapp:main/${ANA}`, title: 'Ana', unread: 1, avatarId: ANA });
    expect((await c.getMessages(`whatsapp:main/${ANA}`)).map((m) => m.text)).toEqual(['antiga']);

    // Live: counts as unread and goes to the same chat.
    ev.emit('messages.upsert', { type: 'notify', messages: [msg('L1', '*nova*', { remoteJid: ANA_LID, remoteJidAlt: ANA }, { messageTimestamp: 1700000050 })] });
    await flush();
    expect(seen.messages.map((m) => [m.chatId, m.author, m.text])).toEqual([[`whatsapp:main/${ANA}`, 'Ana', 'nova']]);
    expect(seen.chats.at(-1)).toMatchObject({ unread: 2 });

    // Group message from a member: author by name.
    ev.emit('messages.upsert', { type: 'notify', messages: [msg('G1', 'oi grupo', { remoteJid: GROUP, participant: ANA_LID })] });
    await flush();
    expect(seen.messages.at(-1)).toMatchObject({ chatId: `whatsapp:main/${GROUP}`, author: 'Ana', authorId: ANA });

    // Edit and delete for everyone.
    ev.emit('messages.upsert', {
      type: 'notify',
      messages: [msg('E1', '', { remoteJid: ANA }, { message: { protocolMessage: { type: 14, key: { id: 'L1' }, editedMessage: { conversation: 'editada' } } } })],
    });
    ev.emit('messages.upsert', { type: 'notify', messages: [msg('R1', '', { remoteJid: ANA }, { message: { protocolMessage: { type: 0, key: { id: 'H1' } } } })] });
    await flush();
    expect(seen.updated.map((m) => m.text)).toEqual(['editada']);
    expect(seen.deleted).toEqual([[`whatsapp:main/${ANA}/H1`]]);
    await c.disconnect();
  });

  it('sends, tags group members and marks as read', async () => {
    const { c, ev, sock, seen, flush } = fakeWhatsApp();
    await c.connect();
    ev.emit('connection.update', { connection: 'open' });
    ev.emit('messaging-history.set', { chats: [], contacts: [{ id: ANA, name: 'Ana' }], messages: [], lidPnMappings: [{ lid: ANA_LID, pn: ANA }] });
    await flush();

    const sent = await c.sendMessage(`whatsapp:main/${GROUP}`, 'oi @Ana');
    expect(sock.sendMessage).toHaveBeenLastCalledWith(GROUP, { text: 'oi @123456789012345', mentions: [ANA_LID] });
    expect(sent).toMatchObject({ outgoing: true, author: 'Você', text: 'oi @Ana' });

    ev.emit('messages.upsert', { type: 'notify', messages: [msg('X1', 'leia')] });
    await flush();
    await c.markRead(`whatsapp:main/${ANA}`);
    expect(sock.readMessages).toHaveBeenCalledWith([expect.objectContaining({ id: 'X1' })]);
    expect(seen.chats.at(-1)).toMatchObject({ id: `whatsapp:main/${ANA}`, unread: 0 });
    await c.disconnect();
  });
});

describe('chats first seen by LID', () => {
  it('merge into the chat under the phone number once the mapping arrives', async () => {
    const { c, ev, sock, seen, flush } = fakeWhatsApp();
    sock.groupFetchAllParticipating.mockResolvedValue({} as never); // nobody's number known yet
    const removed: string[] = [];
    c.on('chatRemoved', (id) => removed.push(id));
    await c.connect();
    ev.emit('connection.update', { connection: 'open' });
    ev.emit('messaging-history.set', {
      chats: [{ id: ANA_LID, unreadCount: 2, conversationTimestamp: 1700000300 }, { id: ANA, conversationTimestamp: 1700000000 }],
      contacts: [{ id: ANA, name: 'Ana' }],
      messages: [msg('A', 'pelo lid', { remoteJid: ANA_LID }), msg('B', 'pelo número')],
    });
    await flush();
    expect((await c.listChats()).filter((x) => x.type === 'dm')).toHaveLength(2);

    ev.emit('lid-mapping.update', { lid: ANA_LID, pn: ANA });
    await flush();
    const dms = (await c.listChats()).filter((x) => x.type === 'dm');
    expect(dms).toEqual([expect.objectContaining({ id: `whatsapp:main/${ANA}`, title: 'Ana', unread: 2, lastMessageAt: 1700000300000 })]);
    expect((await c.getMessages(`whatsapp:main/${ANA}`)).map((m) => m.text).sort()).toEqual(['pelo lid', 'pelo número']);
    expect(removed).toEqual([`whatsapp:main/${ANA_LID}`]);
    expect(seen.chats.at(-1)?.id).toBe(`whatsapp:main/${ANA}`);
    await c.disconnect();
  });
});

