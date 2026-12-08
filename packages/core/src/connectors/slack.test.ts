import { describe, expect, it, vi } from 'vitest';
import type { Message } from '../model.js';
import { SlackConnector } from './slack.js';
import { conversationTitle, encodeMentions, mapFiles, parseMrkdwn, mapSlackMessage, mentionedUsers, mrkdwnToText } from './slack-map.js';

const names: Record<string, string> = { U1: 'Ana', U2: 'Bia', ME: 'Pedro' };
const nameOf = (id: string) => names[id];

describe('slack mapping', () => {
  it('titles channels, private channels, DMs and group DMs', () => {
    expect(conversationTitle({ id: 'C1', name: 'geral' }, nameOf)).toBe('#geral');
    expect(conversationTitle({ id: 'G1', name: 'segredo', is_private: true }, nameOf)).toBe('🔒segredo');
    expect(conversationTitle({ id: 'D1', is_im: true, user: 'U1' }, nameOf)).toBe('Ana');
    expect(conversationTitle({ id: 'G2', is_mpim: true, name: 'mpdm-ana--bia--pedro-1' }, nameOf)).toBe('ana, bia, pedro');
  });

  it('turns mrkdwn tokens into readable text', () => {
    expect(mrkdwnToText('oi <@U1>, veja <#C9|deploys> &amp; <https://x.dev|o PR> <!here>', nameOf)).toBe(
      'oi @Ana, veja #deploys & o PR @here',
    );
    expect(mrkdwnToText('<https://x.dev> &lt;3', nameOf)).toBe('https://x.dev <3');
    expect(mentionedUsers('<@U1> e <@W2|bia>')).toEqual(['U1', 'W2']);
  });

  it('turns emoji codes into emoji and keeps custom ones', () => {
    expect(mrkdwnToText(':package: 478 :small_orange_diamond: ok :+1::skin-tone-2:', nameOf)).toBe('📦 478 🔸 ok 👍🏻');
    expect(mrkdwnToText(':party_parrot: às 10:30:00', nameOf)).toBe(':party_parrot: às 10:30:00');
  });

  it('maps messages: author, outgoing, edits, files', () => {
    const m = mapSlackMessage('slack:main', 'C1', { user: 'U1', text: 'oi', ts: '1700000000.000100', edited: { ts: '1700000005.000000' } }, 'ME', nameOf);
    expect(m).toMatchObject({
      id: 'slack:main/C1/1700000000.000100',
      chatId: 'slack:main/C1',
      author: 'Ana',
      outgoing: false,
      ts: 1700000000000,
      editedAt: 1700000005000,
    });
    expect(mapSlackMessage('slack:main', 'C1', { user: 'ME', ts: '1.0' }, 'ME', nameOf)).toMatchObject({ author: 'Você', outgoing: true });
    expect(mapSlackMessage('slack:main', 'C1', { bot_profile: { name: 'CI' }, ts: '1.0' }, 'ME', nameOf).author).toBe('CI');
  });

  it('parses mrkdwn formatting into spans', () => {
    expect(parseMrkdwn('Há _61 SKUs em Short_ e *2* ~x~ na tela', nameOf)).toEqual([
      { text: 'Há ' },
      { text: '61 SKUs em Short', i: true },
      { text: ' e ' },
      { text: '2', b: true },
      { text: ' ' },
      { text: 'x', s: true },
      { text: ' na tela' },
    ]);
    expect(parseMrkdwn('• `F00119-SC-W-30CT-IM` YoBurn (BH Ever, _RMF_, -27)', nameOf)).toEqual([
      { text: '• ' },
      { text: 'F00119-SC-W-30CT-IM', code: true },
      { text: ' YoBurn (BH Ever, ' },
      { text: 'RMF', i: true },
      { text: ', -27)' },
    ]);
    // Bold with italic inside, links, mentions.
    expect(parseMrkdwn('*a _b_* <https://x.dev|PR> <@U1>', nameOf)).toEqual([
      { text: 'a ', b: true },
      { text: 'b', b: true, i: true },
      { text: ' ' },
      { text: 'PR', href: 'https://x.dev' },
      { text: ' ' },
      { text: '@Ana', mention: true },
    ]);
  });

  it('leaves snake_case, emoji names and unsafe links alone; handles code blocks and quotes', () => {
    expect(parseMrkdwn('use foo_bar_baz :small_orange_diamond: 2*3*4', nameOf)).toEqual([{ text: 'use foo_bar_baz 🔸 2*3*4' }]);
    expect(parseMrkdwn('<javascript:alert(1)|clique>', nameOf)).toEqual([{ text: 'clique' }]);
    expect(parseMrkdwn('antes\n```\nconst a = 1 &lt; 2\n```\n&gt; citado\nfim', nameOf)).toEqual([
      { text: 'antes\n' },
      { text: 'const a = 1 < 2\n', pre: true },
      { text: '\n' },
      { text: 'citado\n', quote: true },
      { text: 'fim' },
    ]);
  });

  it('shows forwarded messages as a quote headed by author and channel', () => {
    const m = mapSlackMessage('slack:main', 'D1', {
      user: 'ME',
      text: '',
      ts: '1.0',
      attachments: [
        { is_share: true, author_name: 'warehouse-agent', channel_name: 'dev-team', text: 'Há _61 SKUs_ <@U1>', fallback: 'x' },
      ],
    }, 'ME', nameOf);
    expect(m.text).toBe('↪ warehouse-agent em #dev-team\nHá 61 SKUs @Ana');
    expect(m.rich).toEqual([
      { text: '↪ warehouse-agent', b: true, quote: true },
      { text: ' em #dev-team\nHá ', quote: true },
      { text: '61 SKUs', i: true, quote: true },
      { text: ' ', quote: true },
      { text: '@Ana', mention: true, quote: true },
    ]);
    // A bot card with title and fields, below the message's own text.
    const card = mapSlackMessage('slack:main', 'C1', {
      bot_profile: { name: 'CI' }, text: 'Deploy', ts: '2.0',
      attachments: [{ title: 'Build #7', title_link: 'https://ci.dev/7', fields: [{ title: 'Status', value: 'ok' }] }],
    }, 'ME', nameOf);
    expect(card.text).toBe('Deploy\nBuild #7\nStatus: ok');
  });

  it('encodes typed @names as real mentions', () => {
    const people = [
      { id: 'B1', handle: 'warehouseagent', name: 'warehouse-agent' },
      { id: 'B2', handle: 'warehouse', name: 'Warehouse' },
      { id: 'U1', handle: 'ana.souza', name: 'Ana Souza' },
    ];
    expect(encodeMentions('@warehouse-agent veja as backorders', people)).toBe('<@B1> veja as backorders');
    expect(encodeMentions('oi @warehouse, @Ana Souza e @here!', people)).toBe('oi <@B2>, <@U1> e <!here>!');
    expect(encodeMentions('mail a@warehouse.com, @ninguem, 1 < 2 & 3 > 2', people)).toBe('mail a@warehouse.com, @ninguem, 1 &lt; 2 &amp; 3 &gt; 2');
  });

  it('maps files and skips the ones Slack hides', () => {
    expect(
      mapFiles([
        { name: 'a.png', mimetype: 'image/png', size: 10, url_private_download: 'https://files.slack.com/a' },
        { name: 'b.svg', mimetype: 'image/svg+xml', url_private: 'https://files.slack.com/b' },
        { name: 'old', mode: 'hidden_by_limit' },
      ]),
    ).toEqual([
      { kind: 'image', name: 'a.png', mime: 'image/png', size: 10, ref: 'https://files.slack.com/a' },
      { kind: 'file', name: 'b.svg', mime: 'image/svg+xml', ref: 'https://files.slack.com/b' },
    ]);
  });
});

/** A Slack with one channel the fake Web API answers for. */
function fakeSlack() {
  const web = {
    auth: { test: vi.fn(async () => ({ ok: true, user_id: 'ME', team: 'Acme' })) },
    users: {
      info: vi.fn(async ({ user }: { user: string }) => ({ user: { profile: { display_name: names[user] ?? '' }, name: user } })),
      list: vi.fn(async () => ({ members: [{ id: 'B1', name: 'warehouse-agent', is_bot: true, profile: { display_name: '' } }, { id: 'U9', name: 'old', deleted: true }] })),
      conversations: vi.fn(async () => ({ channels: [{ id: 'C1', name: 'geral' }, { id: 'D1', is_im: true, user: 'U1' }] })),
    },
    conversations: {
      history: vi.fn(async () => ({
        messages: [
          { user: 'U1', text: 'nova', ts: '300.0', thread_ts: '300.0', reply_count: 1 },
          { user: 'U2', text: 'lida', ts: '200.0' },
          { user: 'ME', text: 'minha', ts: '250.0' },
        ],
      })),
      replies: vi.fn(async () => ({
        messages: [
          { user: 'U1', text: 'nova', ts: '300.0', thread_ts: '300.0' },
          { user: 'U2', text: 'resposta _na thread_', ts: '310.0', thread_ts: '300.0' },
        ],
      })),
      info: vi.fn(async ({ channel }: { channel: string }) => ({
        channel: channel === 'C2' ? { id: 'C2', name: 'novo' } : { id: channel, last_read: '210.0' },
      })),
      mark: vi.fn(async () => {
        throw Object.assign(new Error('missing_scope'), { data: { error: 'missing_scope' } });
      }),
    },
    filesUploadV2: vi.fn(async () => ({ ok: true, files: [] })),
    chat: { postMessage: vi.fn(async ({ text }: { text: string }) => ({ ts: '400.0', message: { user: 'ME', text, ts: '400.0' } })) },
  };
  const socket = { on: vi.fn(), start: vi.fn(async () => {}), disconnect: vi.fn(async () => {}) };
  const c = new SlackConnector({ userToken: 'xoxp-test', appToken: 'xapp-test', web: web as never, socket: socket as never });
  const seen = { messages: [] as Message[], updated: [] as Message[], deleted: [] as string[][] };
  c.on('message', (m) => seen.messages.push(m));
  c.on('messageUpdated', (m) => seen.updated.push(m));
  c.on('messagesDeleted', (ids) => seen.deleted.push(ids));
  return { c, web, socket, seen };
}

describe('SlackConnector', () => {
  it('connects, lists DMs first and counts unread after last_read', async () => {
    const { c, web } = fakeSlack();
    await c.connect();
    expect(c.account).toMatchObject({ status: 'connected', label: 'Slack (Acme)' });

    const chats = await c.listChats();
    expect(chats.map((x) => x.title)).toEqual(['Ana', '#geral']);

    let chat: { unread: number; lastMessageAt: number } | undefined;
    c.on('chat', (x) => (chat = x));
    const msgs = await c.getMessages('slack:main/C1');
    // Thread replies are fetched too (history leaves them out), newest first.
    expect(msgs.map((m) => m.text)).toEqual(['resposta na thread', 'nova', 'minha', 'lida']);
    expect(msgs[0].rich).toContainEqual({ text: 'na thread', i: true });
    // "nova" and the reply are after last_read (210) and not mine.
    expect(chat).toMatchObject({ unread: 2, lastMessageAt: 310_000 });

    // Slack's own counter wins when present (it covers older pages too).
    web.conversations.info.mockResolvedValueOnce({ channel: { id: 'C1', last_read: '210.0', unread_count_display: 42 } } as never);
    await c.getMessages('slack:main/C1');
    expect(chat).toMatchObject({ unread: 42 });
  });

  it('turns socket events into new, edited and deleted messages', async () => {
    const { c, seen } = fakeSlack();
    await c.connect();
    await c.listChats();

    await c.onEvent({ type: 'message', channel: 'C1', user: 'U1', text: 'oi <@U2>', ts: '500.0' });
    expect(seen.messages[0]).toMatchObject({ id: 'slack:main/C1/500.0', author: 'Ana', text: 'oi @Bia' });

    await c.onEvent({ type: 'message', subtype: 'message_changed', channel: 'C1', hidden: true, message: { user: 'U1', text: 'oi!', ts: '500.0', edited: { ts: '501.0' } } });
    expect(seen.updated[0]).toMatchObject({ id: 'slack:main/C1/500.0', text: 'oi!', editedAt: 501_000 });

    await c.onEvent({ type: 'message', subtype: 'message_deleted', channel: 'C1', hidden: true, deleted_ts: '500.0' });
    expect(seen.deleted).toEqual([['slack:main/C1/500.0']]);

    await c.onEvent({ type: 'message', subtype: 'message_replied', channel: 'C1', hidden: true, ts: '600.0' });
    expect(seen.messages).toHaveLength(1);
  });

  it('learns a conversation it has never seen', async () => {
    const { c, seen } = fakeSlack();
    await c.connect();
    const titles: string[] = [];
    c.on('chat', (x) => titles.push(x.title));
    await c.onEvent({ type: 'message', channel: 'C2', user: 'U2', text: 'oi', ts: '700.0' });
    expect(titles).toContain('#novo');
    expect(seen.messages[0].chatId).toBe('slack:main/C2');
  });

  it('sends as the user and keeps read state local without write scopes', async () => {
    const { c, web } = fakeSlack();
    await c.connect();
    await c.listChats();
    const sent = await c.sendMessage('slack:main/C1', 'olá');
    expect(sent).toMatchObject({ id: 'slack:main/C1/400.0', author: 'Você', outgoing: true, text: 'olá' });

    const tagged = await c.sendMessage('slack:main/C1', '@warehouse-agent veja');
    expect(web.chat.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ text: '<@B1> veja' }));
    expect(tagged.text).toBe('@warehouse-agent veja');
    expect(await c.listPeople()).toEqual([{ id: 'B1', handle: 'warehouse-agent', name: 'warehouse-agent', bot: true }]);
    expect(web.users.list).toHaveBeenCalledTimes(1);

    await c.markRead('slack:main/C1');
    await c.markRead('slack:main/C1');
    expect(web.conversations.mark).toHaveBeenCalledTimes(1);
  });

  it('keeps replies in their thread, fetches threads and replies into them', async () => {
    const { c, web, seen } = fakeSlack();
    await c.connect();
    await c.listChats();
    const msgs = await c.getMessages('slack:main/C1');
    const parent = msgs.find((m) => m.text === 'nova')!;
    const reply = msgs.find((m) => m.text === 'resposta na thread')!;
    expect(parent).toMatchObject({ replyCount: 1, authorId: 'U1' });
    expect(parent.threadId).toBeUndefined();
    expect(reply.threadId).toBe('slack:main/C1/300.0');

    const thread = await c.getReplies('slack:main/C1/300.0');
    expect(thread.map((m) => m.text)).toEqual(['nova', 'resposta na thread']);

    await c.sendMessage('slack:main/C1', 'ok', { threadId: 'slack:main/C1/300.0' });
    expect(web.chat.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ thread_ts: '300.0' }));

    await c.sendFile('slack:main/C1', { data: Buffer.from('x'), name: 'a.txt', mime: 'text/plain' }, { caption: '@warehouse-agent olha', threadId: 'slack:main/C1/300.0' });
    expect(web.filesUploadV2).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel_id: 'C1', filename: 'a.txt', initial_comment: '<@B1> olha', thread_ts: '300.0' }),
    );

    // "Also send to channel" replies show in the channel too.
    await c.onEvent({ type: 'message', subtype: 'thread_broadcast', channel: 'C1', user: 'U2', text: 'x', ts: '320.0', thread_ts: '300.0' });
    await c.onEvent({ type: 'message', channel: 'C1', user: 'U2', text: 'y', ts: '330.0', thread_ts: '300.0' });
    expect(seen.messages.map((m) => [m.text, m.threadId])).toEqual([
      ['x', undefined],
      ['y', 'slack:main/C1/300.0'],
    ]);
  });

  it('downloads profile pictures only from Slack\'s image hosts', async () => {
    const { c, web } = fakeSlack();
    web.users.info.mockResolvedValueOnce({ user: { name: 'ana', profile: { image_72: 'https://avatars.slack-edge.com/a.png' } } } as never);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('png', { headers: { 'content-type': 'image/png' } }));
    expect(await c.getAvatar('U1')).toMatchObject({ mime: 'image/png' });
    expect(fetchSpy.mock.calls[0][0]).toBe('https://avatars.slack-edge.com/a.png');
    expect(fetchSpy.mock.calls[0][1]).toBeUndefined(); // no token

    web.users.info.mockResolvedValueOnce({ user: { name: 'bia', profile: { image_72: 'https://evil.example/b.png' } } } as never);
    expect(await c.getAvatar('U2')).toBeUndefined();
    expect(await c.getAvatar('../etc')).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it('reports a bad token as an account error', async () => {
    const { c, web } = fakeSlack();
    web.auth.test.mockRejectedValueOnce(Object.assign(new Error('x'), { data: { error: 'invalid_auth' } }));
    await c.connect();
    expect(c.account).toMatchObject({ status: 'error', error: 'invalid_auth' });
  });

  it('only sends the token to Slack hosts when downloading files', async () => {
    const { c } = fakeSlack();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('png', { headers: { 'content-type': 'image/png' } }));
    expect(await c.downloadMedia('x', { kind: 'image', ref: 'https://evil.example/a.png' })).toBeUndefined();
    expect(await c.downloadMedia('x', { kind: 'image', ref: 'https://files.slack.com.evil.example/a' })).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    const file = await c.downloadMedia('x', { kind: 'image', mime: 'image/png', name: 'a.png', ref: 'https://files.slack.com/a.png' });
    expect(file).toMatchObject({ mime: 'image/png', name: 'a.png' });
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ headers: { authorization: 'Bearer xoxp-test' } });

    fetchSpy.mockResolvedValue(new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }));
    expect(await c.downloadMedia('x', { kind: 'image', ref: 'https://files.slack.com/b' })).toBeUndefined();
    fetchSpy.mockRestore();
  });
});
