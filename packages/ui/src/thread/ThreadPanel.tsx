import { useCallback, useEffect, useRef, useState } from 'react';
import { api, applyChange, type Chat, type FeedItem, type ServerEvent } from '../api';
import { Avatar } from '../Avatar';
import { Attachments } from '../columns/Attachments';
import { repliesLabel, timeLabel } from '../columns/MessageCard';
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
    <aside className="flex h-full w-[440px] shrink-0 flex-col border-l border-zinc-800 bg-zinc-900/60">
      <header className="flex items-center gap-2.5 border-b border-zinc-800 px-4 py-3">
        {threadId ? (
          <button
            onClick={() => onThread(undefined)}
            title="Voltar para a conversa"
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
          <h2 className="truncate font-semibold">{threadId ? 'Thread' : chat?.title ?? '…'}</h2>
          {threadId && chat && <p className="truncate text-xs text-zinc-500">{chat.title}</p>}
        </div>
        <div className="ml-auto flex shrink-0 gap-1">
          {chat && !threadId && (
            <button onClick={() => onPin(chat)} className="rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
              Fixar como coluna
            </button>
          )}
          <button aria-label="Fechar" onClick={onClose} className="rounded px-2 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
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

  const [first, ...replies] = messages;
  return (
    <>
      <div className="scroll-thin flex-1 overflow-y-auto p-4">
        {first && <Bubble m={first} chat={chat} />}
        {first && (
          <div className="my-3 flex items-center gap-2 text-xs text-zinc-500">
            <span>{replies.length ? repliesLabel(replies.length) : 'Nenhuma resposta ainda'}</span>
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
    <div className="scroll-thin flex-1 space-y-2 overflow-y-auto p-4">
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
  const showAuthor = !m.outgoing && chat?.type !== 'dm';
  return (
    <div className={`flex gap-2 ${m.outgoing ? 'justify-end' : ''} ${grouped ? '!mt-0.5' : ''}`}>
      {!m.outgoing && (
        <div className="w-8 shrink-0">{!grouped && <Avatar accountId={m.accountId} id={m.authorId} name={m.author} size={32} />}</div>
      )}
      <div className="flex max-w-[82%] flex-col items-start">
        <div className={`rounded-lg px-3 py-2 text-sm ${m.outgoing ? 'bg-sky-600 text-white' : 'bg-zinc-800'}`}>
          {showAuthor && !grouped && <div className="mb-0.5 text-xs font-semibold text-zinc-400">{m.author}</div>}
          {m.text && <RichText item={m} accent={m.outgoing} className="block" />}
          <Attachments item={m} />
          <div className={`mt-1 text-right text-[10px] ${m.outgoing ? 'text-sky-100/70' : 'text-zinc-500'}`}>
            {m.editedAt && 'editada · '}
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
