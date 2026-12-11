import { useCallback, useEffect, useState } from 'react';
import { api, applyChange, matches, type Chat, type Column as ColumnModel, type FeedItem, type ServerEvent } from '../api';
import { useLiveEvent } from '../live';
import { Composer } from '../thread/Composer';
import { MessageCard, NetworkDot, timeLabel } from './MessageCard';
import { NetworkIcon } from '../icons';
import { Avatar } from '../Avatar';
import { NETWORKS } from '../api';
import { tr, useI18n } from '../i18n';

interface Props {
  column: ColumnModel;
  /** Bumped when an account finishes syncing, so columns refetch. */
  reloadKey: number;
  onOpenChat: (chatId: string, threadId?: string) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

/**
 * What a column is called, in the current language. Preset columns are named
 * after their filter; a pinned chat keeps the chat's own name.
 */
export function columnTitle(column: ColumnModel) {
  const t = tr();
  const f = column.filter;
  if (column.kind === 'chat' || f.chatId) return column.title;
  if (column.kind === 'unread') return f.network ? `${t.unread} · ${NETWORKS[f.network].label}` : t.unread;
  if (f.network) return NETWORKS[f.network].label;
  if (f.chatType === 'dm') return t.dms;
  if (f.chatType === 'group') return t.groups;
  if (f.chatType === 'channel') return t.channels;
  return t.recent;
}

export function Column({ column, reloadKey, onOpenChat, onMove, onRemove }: Props) {
  const { t } = useI18n();
  return (
    <section
      id={`column-${column.id}`}
      className="flex h-full w-full shrink-0 snap-start flex-col border-r border-zinc-800 bg-zinc-950 sm:w-[340px]"
    >
      <header className="group flex items-center gap-2 border-b border-zinc-800 px-3 py-3">
        {column.filter.network && <NetworkIcon network={column.filter.network} size={16} />}
        <h2 className="truncate text-sm font-semibold">{columnTitle(column)}</h2>
        {/* Always visible on touch screens; on hover (or keyboard focus) elsewhere. */}
        <div className="ml-auto flex gap-1 text-zinc-500 transition [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          <IconButton label={t.moveLeft} onClick={() => onMove(-1)}>‹</IconButton>
          <IconButton label={t.moveRight} onClick={() => onMove(1)}>›</IconButton>
          <IconButton label={t.removeColumn} onClick={onRemove}>×</IconButton>
        </div>
      </header>
      {column.kind === 'unread' ? (
        <UnreadBody column={column} reloadKey={reloadKey} onOpenChat={onOpenChat} />
      ) : (
        <FeedBody column={column} reloadKey={reloadKey} onOpenChat={onOpenChat} />
      )}
    </section>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="rounded px-2 py-1 text-base leading-none hover:bg-zinc-800 hover:text-zinc-100 md:px-1.5 md:py-0">
      {children}
    </button>
  );
}

function FeedBody({ column, reloadKey, onOpenChat }: { column: ColumnModel; reloadKey: number; onOpenChat: (id: string, threadId?: string) => void }) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string>();
  const filterKey = JSON.stringify(column.filter);

  useEffect(() => {
    setItems([]);
    setDone(false);
    api.feed(column.filter).then(setItems, (e) => setError(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, reloadKey]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      if (e.type === 'message-updated' || e.type === 'messages-deleted' || e.type === 'chat-removed') return setItems((prev) => applyChange(prev, e));
      if (e.type !== 'message' || !matches(column.filter, e.item)) return;
      setItems((prev) => (prev.some((m) => m.id === e.item.id) ? prev : [e.item, ...prev]));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  useLiveEvent(onEvent);

  const loadMore = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    const older = await api.feed(column.filter, last.ts);
    if (older.length === 0) setDone(true);
    setItems((prev) => [...prev, ...older.filter((o) => !prev.some((p) => p.id === o.id))]);
  };

  const isChat = column.kind === 'chat' && column.filter.chatId;
  const { t } = useI18n();

  return (
    <>
      <div className="scroll-thin flex-1 overflow-y-auto">
        {error && <p className="p-3 text-sm text-red-400">{error}</p>}
        {!error && items.length === 0 && <p className="p-6 text-center text-sm text-zinc-500">{t.noMessages}</p>}
        {items.map((m) => (
          <MessageCard key={m.id} item={m} showChat={!isChat} onOpen={() => onOpenChat(m.chatId, m.threadId ?? (m.replyCount ? m.id : undefined))} />
        ))}
        {items.length >= 50 && !done && (
          <button onClick={loadMore} className="w-full py-3 text-xs text-zinc-400 hover:text-zinc-100">
            {t.loadMore}
          </button>
        )}
      </div>
      {isChat && <Composer chatId={column.filter.chatId!} />}
    </>
  );
}

function UnreadBody({ column, reloadKey, onOpenChat }: { column: ColumnModel; reloadKey: number; onOpenChat: (id: string, threadId?: string) => void }) {
  const [chats, setChats] = useState<Chat[]>([]);
  const filterKey = JSON.stringify(column.filter);
  const { t } = useI18n();

  useEffect(() => {
    api.chats({ ...column.filter, unread: true }).then(setChats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey, reloadKey]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      if (e.type === 'chat-removed') return setChats((prev) => prev.filter((p) => p.id !== e.chatId));
      if (e.type !== 'chat') return;
      const c = e.chat;
      const f = column.filter;
      if ((f.network && f.network !== c.network) || (f.chatType && f.chatType !== c.type)) return;
      setChats((prev) => {
        const rest = prev.filter((p) => p.id !== c.id);
        return c.unread > 0 ? [c, ...rest].sort((a, b) => b.lastMessageAt - a.lastMessageAt) : rest;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey],
  );
  useLiveEvent(onEvent);

  return (
    <div className="scroll-thin flex-1 overflow-y-auto">
      {chats.length === 0 && <p className="p-6 text-center text-sm text-zinc-500">{t.allCaughtUp}</p>}
      {chats.map((c) => (
        <button
          key={c.id}
          onClick={() => onOpenChat(c.id)}
          className="flex w-full items-center gap-2 border-b border-zinc-800 px-3 py-3 text-left hover:bg-zinc-900"
        >
          <span className="relative">
            <Avatar accountId={c.accountId} id={c.avatarId} name={c.title} size={30} />
            <span className="absolute -bottom-1 -right-1 rounded-full bg-zinc-950 p-px">
              <NetworkDot network={c.network} />
            </span>
          </span>
          <span className="truncate text-sm font-medium">{c.title}</span>
          <span className="ml-auto shrink-0 text-xs text-zinc-500">{timeLabel(c.lastMessageAt)}</span>
          <span className="shrink-0 rounded-full bg-sky-500 px-2 py-0.5 text-xs font-semibold text-white tabular-nums">{c.unread}</span>
        </button>
      ))}
    </div>
  );
}
