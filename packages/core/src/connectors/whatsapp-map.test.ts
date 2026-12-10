import { describe, expect, it } from 'vitest';
import type { WAMessage } from 'baileys';
import { encodeWaMentions, mapWaMessage, parseWaText } from './whatsapp-map.js';

const names: Record<string, string> = { '5511911112222@s.whatsapp.net': 'Ana', '5511933334444@s.whatsapp.net': 'Bia' };
const ctx = (over = {}) => ({ accountId: 'whatsapp:main', chatJid: '5511911112222@s.whatsapp.net', nameOf: (j: string) => names[j], ...over });
const wa = (message: WAMessage['message'], key: Partial<WAMessage['key']> = {}, extra: Partial<WAMessage> = {}): WAMessage =>
  ({ key: { remoteJid: '5511911112222@s.whatsapp.net', id: 'ABC', fromMe: false, ...key }, message, messageTimestamp: 1700000000, ...extra }) as WAMessage;

describe('parseWaText', () => {
  it('parses WhatsApp formatting at word edges', () => {
    expect(parseWaText('*oi* _tudo_ ~x~ `y` snake_case_name')).toEqual([
      { text: 'oi', b: true },
      { text: ' ' },
      { text: 'tudo', i: true },
      { text: ' ' },
      { text: 'x', s: true },
      { text: ' ' },
      { text: 'y', code: true },
      { text: ' snake_case_name' },
    ]);
  });

  it('handles code blocks, quotes, links and mentions', () => {
    const spans = parseWaText('```a\nb```\n> citado\nveja https://x.com/a. @5511933334444', (d) => (d === '5511933334444' ? 'Bia' : undefined));
    expect(spans).toEqual([
      { text: 'a\nb', pre: true },
      { text: '\n' },
      { text: 'citado\n', quote: true },
      { text: 'veja ' },
      { text: 'https://x.com/a', href: 'https://x.com/a' },
      { text: '. ' },
      { text: '@Bia', mention: true },
    ]);
  });
});

describe('mapWaMessage', () => {
  it('maps a DM text with the contact name', () => {
    const m = mapWaMessage(wa({ conversation: 'olá' }, {}, { pushName: 'Ana Push' }), ctx())!;
    expect(m).toMatchObject({
      id: 'whatsapp:main/5511911112222@s.whatsapp.net/ABC',
      chatId: 'whatsapp:main/5511911112222@s.whatsapp.net',
      author: 'Ana',
      text: 'olá',
      ts: 1700000000000,
      outgoing: false,
      authorId: '5511911112222@s.whatsapp.net',
    });
  });

  it('uses the push name of unknown group members, and the caption of media', () => {
    const m = mapWaMessage(
      wa({ imageMessage: { caption: 'foto', mimetype: 'image/jpeg', fileLength: 10 } }, { remoteJid: '1@g.us' }, { pushName: 'Zé' }),
      ctx({ chatJid: '1@g.us', senderJid: '5511900000000@s.whatsapp.net' }),
    )!;
    expect(m).toMatchObject({ author: 'Zé', text: 'foto', attachments: [{ kind: 'image', mime: 'image/jpeg', size: 10 }] });
  });

  it('shows replies with the quoted message and skips reactions and protocol messages', () => {
    const reply = mapWaMessage(
      wa({
        extendedTextMessage: {
          text: 'sim',
          contextInfo: { participant: '5511933334444@s.whatsapp.net', quotedMessage: { conversation: 'vamos?' } },
        },
      }),
      ctx(),
    )!;
    expect(reply.rich).toEqual([{ text: 'Bia: vamos?', quote: true }, { text: '\nsim' }]);
    expect(mapWaMessage(wa({ reactionMessage: { text: '👍' } }), ctx())).toBeUndefined();
    expect(mapWaMessage(wa({ protocolMessage: { type: 0 } }), ctx())).toBeUndefined();
    expect(mapWaMessage(wa({ conversation: 'eu' }, { fromMe: true }), ctx())).toMatchObject({ author: 'Você', outgoing: true });
  });

  it('names documents', () => {
    const m = mapWaMessage(wa({ documentMessage: { fileName: 'nota.pdf', mimetype: 'application/pdf' } }), ctx())!;
    expect(m.attachments).toEqual([{ kind: 'file', mime: 'application/pdf', name: 'nota.pdf', size: undefined }]);
  });
});

describe('mentions of people not in the address book', () => {
  it('show the number when the LID is known, and stay as typed otherwise', () => {
    const m = (text: string) =>
      mapWaMessage(
        wa({ extendedTextMessage: { text, contextInfo: { mentionedJid: ['182845700100284@lid', '999999999999999@lid'] } } }),
        ctx({ canon: (j: string) => (j === '182845700100284@lid' ? '5511977778888@s.whatsapp.net' : j) }),
      )!.text;
    expect(m('fyi @182845700100284')).toBe('fyi @+5511977778888');
    expect(m('fyi @999999999999999')).toBe('fyi @999999999999999');
  });
});

describe('encodeWaMentions', () => {
  it('turns @Name into @number and lists the jids', () => {
    const people = [
      { id: '5511911112222@s.whatsapp.net', handle: '5511911112222', name: 'Ana' },
      { id: '99@lid', handle: '5511955556666', name: 'Ana Paula' },
    ];
    expect(encodeWaMentions('oi @Ana Paula e @ana, e-mail a@ana.com', people)).toEqual({
      text: 'oi @99 e @5511911112222, e-mail a@ana.com',
      mentions: ['99@lid', '5511911112222@s.whatsapp.net'],
    });
  });
});
