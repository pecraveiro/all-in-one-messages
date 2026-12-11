import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, NETWORKS, type Account, type Chat, type ServerEvent } from './api';
import { Avatar } from './Avatar';
import { NetworkIcon } from './icons';
import { useLiveEvent } from './live';
import { tr, useI18n } from './i18n';

type Filter = 'all' | 'unread' | Account['network'];

/** Lowercase, no accents, no "#"/"🔒" prefix: what search compares. */
const fold = (s: string) =>
  s
    .replace(/^[#🔒]/u, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const bareTitle = (c: Chat) => c.title.replace(/^[#🔒]/u, '');

function timeLabel(ts: number) {
  if (!ts) return '';
  const { locale } = tr();
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (now.getTime() - ts < 6 * 24 * 3600 * 1000) return d.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '');
  return d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
}

const byRecent = (a: Chat, b: Chat) => b.lastMessageAt - a.lastMessageAt;
const byTitle = (a: Chat, b: Chat) => bareTitle(a).localeCompare(bareTitle(b), tr().locale);

interface Section {
  key: string;
  title: string;
  network: Account['network'];
  chats: Chat[];
  /** Slack-style compact rows (no preview), or Telegram-style rows with picture and last message. */
  compact: boolean;
}

const COLLAPSED_KEY = 'allinone.chatlist.collapsed';

/** Every chat of every account, grouped like each network's own sidebar. */
export function ChatList({
  accounts,
  activeChatId,
  reloadKey,
  onOpen,
}: {
  accounts: Account[];
  activeChatId?: string;
  reloadKey: number;
  onOpen: (chatId: string) => void;
}) {
  const { t, lang } = useI18n();
  const [chats, setChats] = useState<Chat[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'));
    } catch {
      return new Set();
    }
  });

  useEffect(() => {
    api.chats({ preview: true }).then(setChats).catch(console.error);
  }, [reloadKey]);

  const onEvent = useCallback((e: ServerEvent) => {
    if (e.type === 'chat') {
      setChats((prev) => {
        const old = prev.find((c) => c.id === e.chat.id);
        const chat = { ...e.chat, preview: e.chat.preview ?? old?.preview, lastMessageAt: Math.max(e.chat.lastMessageAt, old?.lastMessageAt ?? 0) };
        return old ? prev.map((c) => (c.id === chat.id ? chat : c)) : [chat, ...prev];
      });
    }
    if (e.type === 'message' && !e.item.threadId) {
      const m = e.item;
      setChats((prev) =>
        prev.map((c) =>
          c.id === m.chatId && m.ts >= c.lastMessageAt
            ? {
                ...c,
                lastMessageAt: m.ts,
                preview: {
                  author: m.author,
                  text: m.text.replace(/\s+/g, ' ').trim().slice(0, 140) || (m.attachments.length ? tr().attachmentPreview : ''),
                  outgoing: m.outgoing,
                },
              }
            : c,
        ),
      );
    }
    if (e.type === 'chat-removed') setChats((prev) => prev.filter((c) => c.id !== e.chatId));
  }, []);
  useLiveEvent(onEvent);

  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      return next;
    });

  const searching = query.trim().length > 0;
  const sections = useMemo<Section[]>(() => {
    const q = fold(query.trim());
    const visible = chats.filter(
      (c) =>
        (!q || fold(c.title).includes(q)) &&
        (filter === 'all' || (filter === 'unread' ? c.unread > 0 : c.network === filter)) &&
        // Chats without any activity are clutter, unless searched for (Slack channels always show, as in Slack).
        (q || c.lastMessageAt > 0 || c.unread > 0 || (c.network === 'slack' && c.type === 'channel')),
    );
    const out: Section[] = [];
    for (const a of accounts) {
      const mine = visible.filter((c) => c.accountId === a.id);
      if (!mine.length) continue;
      const label = accounts.filter((x) => x.network === a.network).length > 1 ? a.label : NETWORKS[a.network].label;
      if (a.network === 'slack') {
        const channels = mine.filter((c) => c.type === 'channel').sort(byTitle);
        // Group DMs (mpim) live with the DMs, as in Slack.
        const dms = mine.filter((c) => c.type !== 'channel').sort(byRecent);
        if (channels.length) out.push({ key: `${a.id}:channels`, title: `${label} · ${t.channels}`, network: a.network, chats: channels, compact: true });
        if (dms.length) out.push({ key: `${a.id}:dms`, title: `${label} · ${t.dms}`, network: a.network, chats: dms, compact: true });
      } else {
        out.push({ key: a.id, title: label, network: a.network, chats: mine.sort(byRecent), compact: false });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chats, accounts, query, filter, lang]);

  const networks = [...new Set(accounts.map((a) => a.network))];
  const unreadTotal = chats.filter((c) => c.unread > 0).length;
  const chips: { key: Filter; label: React.ReactNode }[] = [
    { key: 'all', label: t.all },
    { key: 'unread', label: `${t.unread}${unreadTotal ? ` ${unreadTotal}` : ''}` },
    ...networks.map((n) => ({ key: n as Filter, label: <NetworkIcon network={n} size={13} /> })),
  ];

  return (
    <aside className="absolute inset-0 z-20 flex flex-col bg-zinc-950 md:static md:z-auto md:w-[280px] md:shrink-0 md:border-r md:border-zinc-800/80 md:bg-zinc-900/40">
      <div className="space-y-2 border-b border-zinc-800 p-3">
        <div className="relative">
          <svg className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
            placeholder={t.searchChats}
            aria-label={t.searchChats}
            type="search"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-800/60 py-2 pl-8 pr-2 text-base placeholder:text-zinc-500 md:py-1.5 md:text-sm placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <div className="scroll-thin flex gap-1 overflow-x-auto">
          {chips.map((c) => (
            <button
              key={c.key}
              onClick={() => setFilter(c.key)}
              title={c.key in NETWORKS ? t.only(NETWORKS[c.key as Account['network']].label) : undefined}
              className={`flex h-8 shrink-0 items-center rounded-full px-3 text-xs transition md:h-6 md:px-2.5 ${
                filter === c.key ? 'bg-sky-600 text-white' : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="scroll-thin flex-1 overflow-y-auto py-1">
        {sections.map((s) => {
          const closed = collapsed.has(s.key) && !searching;
          return (
            <section key={s.key} className="mb-1">
              <button
                onClick={() => toggle(s.key)}
                className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-xs font-semibold text-zinc-400 hover:text-zinc-200"
              >
                <svg className={`size-3 transition ${closed ? '-rotate-90' : ''}`} viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6 9l6 6 6-6z" />
                </svg>
                <NetworkIcon network={s.network} size={12} />
                <span className="truncate">{s.title}</span>
                <span className="ml-auto font-normal text-zinc-600">{s.chats.length}</span>
              </button>
              {!closed &&
                s.chats.map((c) =>
                  s.compact ? (
                    <CompactRow key={c.id} chat={c} active={c.id === activeChatId} onOpen={onOpen} />
                  ) : (
                    <RichRow key={c.id} chat={c} active={c.id === activeChatId} onOpen={onOpen} />
                  ),
                )}
            </section>
          );
        })}
        {sections.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-zinc-500">
            {searching ? t.noChatsFound : filter === 'unread' ? t.allRead : t.noChatsYet}
          </p>
        )}
      </div>
    </aside>
  );
}

const rowClass = (active: boolean) =>
  `flex w-full items-center gap-2 text-left transition ${active ? 'bg-sky-600/25 text-white' : 'hover:bg-zinc-800/70'}`;

const UnreadBadge = ({ n }: { n: number }) => (
  <span className="ml-auto shrink-0 rounded-full bg-sky-600 px-1.5 text-[10px] font-semibold leading-4 text-white">{n > 99 ? '99+' : n}</span>
);

/** Slack-like: "# canal" / "🔒 canal" / person, bold when unread. */
function CompactRow({ chat, active, onOpen }: { chat: Chat; active: boolean; onOpen: (id: string) => void }) {
  const unread = chat.unread > 0;
  const isPrivate = chat.title.startsWith('🔒');
  return (
    <button onClick={() => onOpen(chat.id)} title={chat.title} className={`${rowClass(active)} px-4 py-2 text-sm md:py-[5px]`}>
      {chat.type === 'dm' ? (
        <Avatar accountId={chat.accountId} id={chat.avatarId} name={chat.title} size={18} />
      ) : chat.type === 'group' && !chat.title.match(/^[#🔒]/u) ? (
        <span className="w-[18px] text-center text-zinc-500">👥</span>
      ) : isPrivate ? (
        <svg className="size-[18px] p-[2px] text-zinc-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V8a4 4 0 018 0v3" />
        </svg>
      ) : (
        <span className="w-[18px] text-center text-base leading-none text-zinc-500">#</span>
      )}
      <span className={`truncate ${unread ? 'font-semibold text-zinc-50' : 'text-zinc-400'}`}>{bareTitle(chat)}</span>
      {unread && <UnreadBadge n={chat.unread} />}
    </button>
  );
}

/** Telegram-like: picture, name, time and the last message. */
function RichRow({ chat, active, onOpen }: { chat: Chat; active: boolean; onOpen: (id: string) => void }) {
  const unread = chat.unread > 0;
  const p = chat.preview;
  // Channel posts are signed by the channel itself: no need to repeat its name.
  const who = p && (p.outgoing ? tr().you : chat.type !== 'dm' && p.author !== chat.title ? p.author : undefined);
  return (
    <button onClick={() => onOpen(chat.id)} className={`${rowClass(active)} px-3 py-2`}>
      <Avatar accountId={chat.accountId} id={chat.avatarId} name={chat.title} size={40} />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`truncate text-sm ${unread ? 'font-semibold text-zinc-50' : 'font-medium text-zinc-200'}`}>{chat.title}</span>
          <span className={`ml-auto shrink-0 text-[11px] ${unread ? 'text-sky-400' : 'text-zinc-500'}`}>{timeLabel(chat.lastMessageAt)}</span>
        </span>
        <span className="flex items-center gap-2">
          <span className={`truncate text-xs ${unread ? 'text-zinc-300' : 'text-zinc-500'}`}>
            {p ? (
              <>
                {who && <span className="text-zinc-400">{who}: </span>}
                {p.text}
              </>
            ) : (
              ' '
            )}
          </span>
          {unread && <UnreadBadge n={chat.unread} />}
        </span>
      </span>
    </button>
  );
}
