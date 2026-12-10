import type { Account, Attachment, Chat, Column, ColumnFilter, FeedItem, Network, Person, ServerEvent } from '@allinone/core/model';

export type { Account, Attachment, Chat, Column, ColumnFilter, FeedItem, Network, Person, ServerEvent };

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json', ...init.headers } : init?.headers,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined) as [string, string][];
  return entries.length ? '?' + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])) : '';
};

export const api = {
  accounts: () => http<Account[]>('/api/accounts'),
  submitLogin: (accountId: string, value: string) =>
    http<{ ok: true }>(`/api/accounts/${encodeURIComponent(accountId)}/login`, { method: 'POST', body: JSON.stringify({ value }) }),
  restartLogin: (accountId: string) =>
    http<{ ok: true }>(`/api/accounts/${encodeURIComponent(accountId)}/login/restart`, { method: 'POST' }),
  people: (accountId: string) => http<Person[]>(`/api/accounts/${encodeURIComponent(accountId)}/people`),
  chats: (filter: ColumnFilter & { unread?: boolean; preview?: boolean } = {}) =>
    http<Chat[]>(
      '/api/chats' +
        qs({ network: filter.network, chatType: filter.chatType, unread: filter.unread ? 1 : undefined, preview: filter.preview ? 1 : undefined }),
    ),
  feed: (filter: ColumnFilter, before?: number) =>
    http<FeedItem[]>('/api/feed' + qs({ ...filter, before, limit: 50 })),
  messages: (chatId: string, before?: number) =>
    http<FeedItem[]>(`/api/chats/${encodeURIComponent(chatId)}/messages` + qs({ before })),
  send: (chatId: string, text: string, threadId?: string) =>
    http<FeedItem>(`/api/chats/${encodeURIComponent(chatId)}/messages`, { method: 'POST', body: JSON.stringify({ text, threadId }) }),
  /** Uploads a file as the raw body; the caption goes along as its message text. */
  sendFile: (chatId: string, file: File, opts: { caption?: string; threadId?: string } = {}) =>
    http<FeedItem | { ok: true }>(
      `/api/chats/${encodeURIComponent(chatId)}/files` +
        qs({ name: file.name || 'arquivo', type: file.type || undefined, caption: opts.caption || undefined, threadId: opts.threadId }),
      { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream' } },
    ),
  thread: (messageId: string) => http<FeedItem[]>(`/api/messages/${encodeURIComponent(messageId)}/thread`),
  markRead: (chatId: string) => http<{ ok: true }>(`/api/chats/${encodeURIComponent(chatId)}/read`, { method: 'POST' }),
  columns: () => http<Column[]>('/api/columns'),
  saveColumns: (cols: Column[]) => http<Column[]>('/api/columns', { method: 'PUT', body: JSON.stringify(cols) }),
};

/** Applies a live edit or deletion to a list of messages; returns the same list if unaffected. */
export function applyChange(list: FeedItem[], e: ServerEvent): FeedItem[] {
  if (e.type === 'message-updated') {
    return list.some((m) => m.id === e.item.id) ? list.map((m) => (m.id === e.item.id ? e.item : m)) : list;
  }
  if (e.type === 'messages-deleted') {
    const gone = new Set(e.ids);
    return list.some((m) => gone.has(m.id)) ? list.filter((m) => !gone.has(m.id)) : list;
  }
  if (e.type === 'chat-removed') {
    return list.some((m) => m.chatId === e.chatId) ? list.filter((m) => m.chatId !== e.chatId) : list;
  }
  return list;
}

/** Does a live message belong in a column with this filter? */
export const matches = (f: ColumnFilter, m: FeedItem) =>
  (!f.network || f.network === m.network) && (!f.chatType || f.chatType === m.chatType) && (!f.chatId || f.chatId === m.chatId);

export const NETWORKS: Record<Network, { label: string; color: string }> = {
  telegram: { label: 'Telegram', color: '#2AABEE' },
  slack: { label: 'Slack', color: '#E01E5A' },
  whatsapp: { label: 'WhatsApp', color: '#25D366' },
  demo: { label: 'Demo', color: '#F59E0B' },
};
