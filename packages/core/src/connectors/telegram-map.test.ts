import { describe, expect, it } from 'vitest';
import { entityName, mapAttachments, mapDialog, mapEntities, mapMessage } from './telegram-map.js';

const ACC = 'telegram:main';

describe('telegram mapping', () => {
  it('turns entities into formatted spans', () => {
    const text = 'Oferta 🔥 hoje: veja site.com ou aqui @ana';
    // Offsets are UTF-16, like JS strings: the emoji counts as 2.
    expect(
      mapEntities(text, [
        { className: 'MessageEntityBold', offset: 0, length: 6 },
        { className: 'MessageEntityItalic', offset: 10, length: 4 },
        { className: 'MessageEntityUrl', offset: 21, length: 8 },
        { className: 'MessageEntityTextUrl', offset: 33, length: 4, url: 'javascript:alert(1)' },
        { className: 'MessageEntityMention', offset: 38, length: 4 },
      ]),
    ).toEqual([
      { text: 'Oferta', b: true },
      { text: ' 🔥 ' },
      { text: 'hoje', i: true },
      { text: ': veja ' },
      { text: 'site.com', href: 'https://site.com' },
      { text: ' ou aqui ' },
      { text: '@ana', mention: true },
    ]);
    expect(mapEntities('sem nada', [])).toBeUndefined();
  });

  it('maps dialogs to chats with the right type', () => {
    const base = { unreadCount: 2, date: 1_700_000_000 };
    expect(mapDialog(ACC, { ...base, id: 42, name: 'Ana', isUser: true, isGroup: false, isChannel: false })).toEqual({
      id: 'telegram:main/42',
      accountId: ACC,
      network: 'telegram',
      title: 'Ana',
      type: 'dm',
      unread: 2,
      lastMessageAt: 1_700_000_000_000,
      avatarId: '42',
    });
    expect(mapDialog(ACC, { ...base, id: -100, title: 'Guilda', isUser: false, isGroup: true, isChannel: true }).type).toBe('group');
    expect(mapDialog(ACC, { ...base, id: -200, title: 'News', isUser: false, isGroup: false, isChannel: true }).type).toBe('channel');
  });

  it('names senders from users, chats and usernames', () => {
    expect(entityName({ firstName: 'Ana', lastName: 'Lima' })).toBe('Ana Lima');
    expect(entityName({ firstName: 'Ana', lastName: null })).toBe('Ana');
    expect(entityName({ username: 'ana' })).toBe('@ana');
    expect(entityName({ title: 'Canal' })).toBe('Canal');
    expect(entityName(undefined)).toBe('Desconhecido');
  });

  it('maps incoming and outgoing messages', () => {
    const incoming = mapMessage(ACC, { id: 7, chatId: -100, message: 'oi', date: 1_700_000_001, sender: { firstName: 'Ana' } });
    expect(incoming).toMatchObject({
      id: 'telegram:main/-100/7',
      chatId: 'telegram:main/-100',
      author: 'Ana',
      text: 'oi',
      ts: 1_700_000_001_000,
      outgoing: false,
      attachments: [],
    });
    expect(mapMessage(ACC, { id: 8, message: 'eu', date: 1, out: true }, '42')).toMatchObject({
      chatId: 'telegram:main/42',
      author: 'Você',
      outgoing: true,
    });
  });

  it('maps media to attachment kinds', () => {
    expect(mapAttachments({ id: 1, date: 0, media: { className: 'MessageMediaPhoto' }, photo: {} })).toEqual([{ kind: 'image', mime: 'image/jpeg' }]);
    expect(mapAttachments({ id: 1, date: 0, media: { className: 'MessageMediaWebPage' } })).toEqual([]);
    expect(
      mapAttachments({
        id: 1,
        date: 0,
        media: { className: 'MessageMediaDocument' },
        document: { attributes: [{ className: 'DocumentAttributeFilename', fileName: 'a.pdf' }] },
      }),
    ).toEqual([{ kind: 'file', name: 'a.pdf' }]);
    expect(mapAttachments({ id: 1, date: 0, media: { className: 'MessageMediaDocument' }, sticker: {}, document: {} })).toEqual([
      { kind: 'sticker' },
    ]);
  });

  it('keeps mime and size, and shows plain images sent as files inline', () => {
    const doc = (mimeType: string, fileName?: string) => ({
      id: 1,
      date: 0,
      media: { className: 'MessageMediaDocument' },
      document: { mimeType, size: { toString: () => '2048' }, attributes: fileName ? [{ className: 'DocumentAttributeFilename', fileName }] : [] },
    });
    expect(mapAttachments(doc('image/png', 'print.png'))).toEqual([{ kind: 'image', mime: 'image/png', size: 2048, name: 'print.png' }]);
    expect(mapAttachments(doc('image/svg+xml', 'logo.svg'))[0].kind).toBe('file');
    expect(mapAttachments({ ...doc('video/mp4'), video: {} })).toEqual([{ kind: 'video', mime: 'video/mp4', size: 2048 }]);
    expect(mapAttachments({ ...doc('audio/ogg'), voice: {} })[0]).toMatchObject({ kind: 'audio', mime: 'audio/ogg' });
  });

  it('marks edited messages, except hidden edits', () => {
    expect(mapMessage(ACC, { id: 1, chatId: 5, date: 10, editDate: 20 }).editedAt).toBe(20_000);
    expect(mapMessage(ACC, { id: 1, chatId: 5, date: 10, editDate: 20, editHide: true }).editedAt).toBeUndefined();
    expect(mapMessage(ACC, { id: 1, chatId: 5, date: 10 })).not.toHaveProperty('editedAt');
  });
});
