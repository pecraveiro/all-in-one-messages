import { useCallback, useEffect, useRef, useState } from 'react';
import { api, applyChange, type Chat, type FeedItem, type ServerEvent } from '../api';
import { useLiveEvent } from '../live';
import { Attachments } from '../columns/Attachments';
import { timeLabel } from '../columns/MessageCard';
import { Composer } from './Composer';
import { RichText } from '../RichText';
import { NetworkIcon } from '../icons';

/** Side panel with a single conversation, oldest message at the top. */
export function ThreadPanel({ chatId, onClose, onPin }: { chatId: string; onClose: () => void; onPin: (chat: Chat) => void }) {
  const [chat, setChat] = useState<Chat>();
  const [messages, setMessages] = useState<FeedItem[]>([]);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]);
    api.chats().then((all) => setChat(all.find((c) => c.id === chatId)));
    api.messages(chatId).then((m) => setMessages([...m].reverse()));
    api.markRead(chatId).catch(() => {});
  }, [chatId]);

  // Block body on purpose: scrollIntoView() returns a Promise in newer
  // browsers, and an effect must not return anything but a cleanup function.
  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [messages.length]);

  const onEvent = useCallback(
    (e: ServerEvent) => {
      if (e.type === 'message' && e.item.chatId === chatId) {
        setMessages((prev) => (prev.some((m) => m.id === e.item.id) ? prev : [...prev, e.item]));
        if (!e.item.outgoing) api.markRead(chatId).catch(() => {});
      }
      if (e.type === 'chat' && e.chat.id === chatId) setChat(e.chat);
      if (e.type === 'chat-removed' && e.chatId === chatId) onClose();
      if (e.type === 'message-updated' || e.type === 'messages-deleted') setMessages((prev) => applyChange(prev, e));
    },
    [chatId, onClose],
  );
  useLiveEvent(onEvent);

  return (
    <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-zinc-800 bg-zinc-900/60">
      <header className="flex items-center gap-2 border-b border-zinc-800 px-4 py-3">
        {chat && <NetworkIcon network={chat.network} size={18} />}
        <h2 className="truncate font-semibold">{chat?.title ?? '…'}</h2>
        <div className="ml-auto flex gap-1">
          {chat && (
            <button onClick={() => onPin(chat)} className="rounded px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
              Fixar como coluna
            </button>
          )}
          <button aria-label="Fechar" onClick={onClose} className="rounded px-2 py-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100">
            ×
          </button>
        </div>
      </header>
      <div className="scroll-thin flex-1 space-y-2 overflow-y-auto p-4">
        {messages.map((m) => (
          <div key={m.id} className={m.outgoing ? 'flex justify-end' : 'flex'}>
            <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.outgoing ? 'bg-sky-600 text-white' : 'bg-zinc-800'}`}>
              {!m.outgoing && chat?.type !== 'dm' && <div className="mb-0.5 text-xs font-semibold text-zinc-400">{m.author}</div>}
              {m.text && <RichText item={m} accent={m.outgoing} className="block" />}
              <Attachments item={m} />
              <div className={`mt-1 text-right text-[10px] ${m.outgoing ? 'text-sky-100/70' : 'text-zinc-500'}`}>
                {m.editedAt && 'editada · '}
                {timeLabel(m.ts)}
              </div>
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <Composer chatId={chatId} autoFocus />
    </aside>
  );
}
