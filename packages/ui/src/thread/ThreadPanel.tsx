import { useCallback, useEffect, useRef, useState } from 'react';
import { api, applyChange, type Chat, type FeedItem, type ServerEvent } from '../api';
import { Avatar } from '../Avatar';
import { Attachments } from '../columns/Attachments';
import { authorLabel, repliesLabel, timeLabel } from '../columns/MessageCard';
import { useI18n } from '../i18n';
import { NetworkIcon } from '../icons';
import { useLiveEvent } from '../live';
import { RichText } from '../RichText';
import { Composer } from './Composer';

interface Props {
  chatId: string;
  /** Open straight into this thread (global id of its first message). */
  threadId?: string;
  onThread: (threadId: string | undefined) => void;
  onClose: () => void;
  onPin: (chat: Chat) => void;
}

/** Side panel with one conversation (oldest message at the top), or one of its threads. */
export function ThreadPanel({ chatId, threadId, onThread, onClose, onPin }: Props) {
  const [chat, setChat] = useState<Chat>();
  const { t } = useI18n();

  useEffect(() => {
    api.chats().then((all) => setChat(all.find((c) => c.id === chatId)));
  }, [chatId]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      if (e.type === 'chat' && e.chat.id === chatId) setChat(e.chat);
      if (e.type === 'chat-removed' && e.chatId === chatId) onClose();
    },
    [chatId, onClose],
  );
  useLiveEvent(onEvent);

  return (
    // Phones: full screen. Tablets and laptops: a drawer over the columns. Wide screens: a side panel.
    <aside className="fixed inset-0 z-30 flex flex-col bg-zinc-900 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] md:left-auto md:w-[440px] md:border-l md:border-zinc-800 md:shadow-2xl md:shadow-black/60 xl:static xl:z-auto xl:h-full xl:shrink-0 xl:bg-zinc-900/60 xl:p-0 xl:shadow-none">
      <header className="flex items-center gap-2.5 border-b border-zinc-800 px-3 py-3 md:px-4">
        {!threadId && (
          <button
            aria-label={t.close}
            onClick={onClose}
            className="-ml-1 rounded px-1.5 py-0.5 text-lg leading-none text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 md:hidden"
          >
            ←
          </button>
        )}
        {threadId ? (
          <button
            onClick={() => onThread(undefined)}
            title={t.backToChat}
            aria-label={t.backToChat}
            className="-ml-1 rounded px-1.5 py-0.5 text-lg leading-none text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            ←
          </button>
        ) : (
          chat && (
            <span className="relative">
              <Avatar accountId={chat.accountId} id={chat.avatarId} name={chat.title} size={30} />
              <span className="absolute -bottom-1 -right-1 rounded-full bg-zinc-900 p-px">
                <NetworkIcon network={chat.network} size={13} />
              </span>
            </span>
          )
        )}
        <div className="min-w-0">
          <h2 className="truncate font-semibold">{threadId ? t.thread : chat?.title ?? '…'}</h2>
          {threadId && chat && <p className="truncate text-xs text-zinc-500">{chat.title}</p>}
        </div>
        <div className="ml-auto flex shrink-0 gap-1">
          {chat && !threadId && (
            <button onClick={() => onPin(chat)} title={t.pinAsColumn} className="rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
              <span className="sm:hidden">📌 {t.pin}</span>
              <span className="hidden sm:inline">{t.pinAsColumn}</span>
            </button>
          )}
          <button aria-label={t.close} title={t.close} onClick={onClose} className="hidden rounded px-2 py-1 text-zinc-400 md:block hover:bg-zinc-800 hover:text-zinc-100">
            ×
          </button>
        </div>
      </header>
      {threadId ? (
        <ThreadView key={threadId} chatId={chatId} threadId={threadId} chat={chat} />
      ) : (
        <ConversationView key={chatId} chatId={chatId} chat={chat} onThread={onThread} />
      )}
    </aside>
  );
}

function ConversationView({ chatId, chat, onThread }: { chatId: string; chat?: Chat; onThread: (id: string) => void }) {
  const [messages, setMessages] = useState<FeedItem[]>([]);
  const bottom = useScrollToEnd(messages.length);

  useEffect(() => {
    api.messages(chatId).then((m) => setMessages([...m].reverse()));
    api.markRead(chatId).catch(() => {});
  }, [chatId]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      // Replies stay in their thread; their first message's count updates instead.
      if (e.type === 'message' && e.item.chatId === chatId && !e.item.threadId) {
        setMessages((prev) => (prev.some((m) => m.id === e.item.id) ? prev : [...prev, e.item]));
        if (!e.item.outgoing) api.markRead(chatId).catch(() => {});
      }
      if (e.type === 'message-updated' || e.type === 'messages-deleted') setMessages((prev) => applyChange(prev, e));
    },
    [chatId],
  );
  useLiveEvent(onEvent);

  return (
    <>
      <MessageList messages={messages} chat={chat} bottom={bottom} onThread={onThread} />
      <Composer chatId={chatId} autoFocus />
    </>
  );
}

function ThreadView({ chatId, threadId, chat }: { chatId: string; threadId: string; chat?: Chat }) {
  const [messages, setMessages] = useState<FeedItem[]>([]);
  const bottom = useScrollToEnd(messages.length);

  useEffect(() => {
    api.thread(threadId).then(setMessages);
  }, [threadId]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      if (e.type === 'message' && e.item.threadId === threadId) {
        setMessages((prev) => (prev.some((m) => m.id === e.item.id) ? prev : [...prev, e.item]));
      }
      if (e.type === 'message-updated' || e.type === 'messages-deleted') setMessages((prev) => applyChange(prev, e));
    },
    [threadId],
  );
  useLiveEvent(onEvent);

  const { t } = useI18n();
  const [first, ...replies] = messages;
  return (
    <>
      <div className="scroll-thin flex-1 overflow-y-auto p-3 md:p-4">
        {first && <Bubble m={first} chat={chat} />}
        {first && (
          <div className="my-3 flex items-center gap-2 text-xs text-zinc-500">
            <span>{replies.length ? repliesLabel(replies.length) : t.noRepliesYet}</span>
            <span className="h-px flex-1 bg-zinc-800" />
          </div>
        )}
        <div className="space-y-2">
          {replies.map((m) => (
            <Bubble key={m.id} m={m} chat={chat} />
          ))}
        </div>
        <div ref={bottom} />
      </div>
      <Composer chatId={chatId} threadId={threadId} autoFocus />
    </>
  );
}

function useScrollToEnd(count: number) {
  const bottom = useRef<HTMLDivElement>(null);
  // Block body on purpose: scrollIntoView() returns a Promise in newer
  // browsers, and an effect must not return anything but a cleanup function.
  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [count]);
  return bottom;
}

function MessageList({
  messages,
  chat,
  bottom,
  onThread,
}: {
  messages: FeedItem[];
  chat?: Chat;
  bottom: React.RefObject<HTMLDivElement | null>;
  onThread: (id: string) => void;
}) {
  return (
    <div className="scroll-thin flex-1 space-y-2 overflow-y-auto p-3 md:p-4">
      {messages.map((m, i) => (
        <Bubble key={m.id} m={m} chat={chat} grouped={sameAuthor(messages[i - 1], m)} onThread={onThread} />
      ))}
      <div ref={bottom} />
    </div>
  );
}

/** Consecutive messages from the same person within 5 minutes share one avatar. */
const sameAuthor = (prev: FeedItem | undefined, m: FeedItem) =>
  Boolean(prev && prev.author === m.author && prev.outgoing === m.outgoing && m.ts - prev.ts < 5 * 60_000 && !prev.replyCount);

function Bubble({ m, chat, grouped, onThread }: { m: FeedItem; chat?: Chat; grouped?: boolean; onThread?: (id: string) => void }) {
  const { t } = useI18n();
  const showAuthor = !m.outgoing && chat?.type !== 'dm';
  return (
    <div className={`flex gap-2 ${m.outgoing ? 'justify-end' : ''} ${grouped ? '!mt-0.5' : ''}`}>
      {!m.outgoing && (
        <div className="w-8 shrink-0">{!grouped && <Avatar accountId={m.accountId} id={m.authorId} name={m.author} size={32} />}</div>
      )}
      <div className="flex min-w-0 max-w-[85%] flex-col items-start md:max-w-[82%]">
        <div className={`max-w-full rounded-lg px-3 py-2 text-sm [overflow-wrap:anywhere] ${m.outgoing ? 'bg-sky-600 text-white' : 'bg-zinc-800'}`}>
          {showAuthor && !grouped && <div className="mb-0.5 text-xs font-semibold text-zinc-400">{authorLabel(m)}</div>}
          {m.text && <RichText item={m} accent={m.outgoing} className="block" />}
          <Attachments item={m} />
          <div className={`mt-1 text-right text-[10px] ${m.outgoing ? 'text-sky-100/70' : 'text-zinc-500'}`}>
            {m.editedAt && `${t.edited} · `}
            {timeLabel(m.ts)}
          </div>
        </div>
        {m.replyCount && onThread ? (
          <button
            onClick={() => onThread(m.id)}
            className={`mt-1 rounded px-1.5 py-0.5 text-xs font-medium text-sky-400 hover:bg-zinc-800 ${m.outgoing ? 'self-end' : ''}`}
          >
            💬 {repliesLabel(m.replyCount)}
          </button>
        ) : null}
      </div>
    </div>
  );
}
