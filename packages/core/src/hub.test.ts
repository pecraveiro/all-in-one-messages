import { afterEach, describe, expect, it } from 'vitest';
import { DemoConnector } from './connectors/demo.js';
import { Hub } from './hub.js';
import type { ServerEvent } from './model.js';
import { DEFAULT_COLUMNS, Store } from './store/db.js';

describe('Hub + Store with the demo connector', () => {
  let store: Store;
  let hub: Hub;

  const setup = async () => {
    store = new Store();
    hub = new Hub(store);
    // Long interval so no random messages arrive during the test.
    await hub.add(new DemoConnector('test', 60_000));
  };

  afterEach(async () => {
    await hub.shutdown();
    store.close();
  });

  it('syncs chats and history into the store', async () => {
    await setup();
    const chats = store.listChats();
    // The mixed demo: 4 WhatsApp + 4 Slack + 3 Telegram chats.
    expect(chats).toHaveLength(11);
    expect(store.feed({}, { limit: 100 })).toHaveLength(36);
  });

  it('filters the feed by chat type and chat id', async () => {
    await setup();
    const dms = store.feed({ chatType: 'dm' }, { limit: 100 });
    expect(dms.length).toBe(16);
    expect(dms.every((m) => m.chatType === 'dm')).toBe(true);

    const channel = store.listChats({ chatType: 'channel' })[0];
    const items = store.feed({ chatId: channel.id });
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((m) => m.chatId === channel.id && m.chatTitle === channel.title)).toBe(true);
  });

  it('returns the feed newest first and paginates with before', async () => {
    await setup();
    const page1 = store.feed({}, { limit: 5 });
    const ts = page1.map((m) => m.ts);
    expect([...ts].sort((a, b) => b - a)).toEqual(ts);
    const page2 = store.feed({}, { limit: 5, before: page1[4].ts });
    expect(page2.every((m) => m.ts < page1[4].ts)).toBe(true);
  });

  it('sends a message, stores it and broadcasts it', async () => {
    await setup();
    const events: ServerEvent[] = [];
    hub.subscribe((e) => events.push(e));
    const chatId = store.listChats({ chatType: 'dm' })[0].id;

    await hub.send(chatId, 'olá');

    expect(store.feed({ chatId }, { limit: 1 })[0]).toMatchObject({ text: 'olá', outgoing: true });
    expect(events.some((e) => e.type === 'message' && e.item.text === 'olá')).toBe(true);
  });

  it('marks a chat as read', async () => {
    await setup();
    const unread = store.listChats({ unreadOnly: true });
    expect(unread.length).toBeGreaterThan(0);

    await hub.markRead(unread[0].id);
    const after = store.listChats({ unreadOnly: true });
    expect(after).toHaveLength(unread.length - 1);
    expect(after.some((c) => c.id === unread[0].id)).toBe(false);
  });

  it('persists columns and falls back to defaults', () => {
    store = new Store();
    hub = new Hub(store);
    expect(store.getColumns()).toEqual(DEFAULT_COLUMNS);
    const cols = [{ id: 'x', kind: 'chat' as const, title: 'X', filter: { chatId: 'a/b' } }];
    store.setColumns(cols);
    expect(store.getColumns()).toEqual(cols);
  });
});
