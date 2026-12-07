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
    expect(chats).toHaveLength(4);
    expect(store.feed({}, { limit: 100 })).toHaveLength(20);
  });

  it('filters the feed by chat type and chat id', async () => {
    await setup();
    const dms = store.feed({ chatType: 'dm' }, { limit: 100 });
    expect(dms.length).toBe(10);
    expect(dms.every((m) => m.chatType === 'dm')).toBe(true);

    const chatId = store.listChats({ chatType: 'channel' })[0].id;
    const items = store.feed({ chatId });
    expect(items.every((m) => m.chatId === chatId && m.chatTitle === '#engenharia')).toBe(true);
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
    const chat = store.listChats()[0];
    store.upsertChat({ ...chat, unread: 3 });
    expect(store.listChats({ unreadOnly: true })).toHaveLength(1);

    await hub.markRead(chat.id);
    expect(store.listChats({ unreadOnly: true })).toHaveLength(0);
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
