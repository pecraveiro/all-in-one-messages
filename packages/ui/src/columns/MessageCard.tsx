import type { FeedItem } from '../api';
import { Avatar } from '../Avatar';
import { NetworkIcon } from '../icons';
import { RichText } from '../RichText';
import { Attachments } from './Attachments';
import { tr, useI18n } from '../i18n';

export const timeLabel = (ts: number) => {
  const t = tr();
  const diff = Date.now() - ts;
  if (diff < 60_000) return t.now;
  if (diff < 3_600_000) return t.minutes(Math.floor(diff / 60_000));
  if (diff < 86_400_000) return new Date(ts).toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' });
  return new Date(ts).toLocaleDateString(t.locale, { day: '2-digit', month: 'short' });
};

export function NetworkDot({ network }: { network: FeedItem['network'] }) {
  return <NetworkIcon network={network} size={14} />;
}

export const repliesLabel = (n: number) => tr().replies(n);

/** The core stores the user's own name in Portuguese ("Você"); show it in the current language. */
export const authorLabel = (item: Pick<FeedItem, 'author' | 'outgoing'>) => (item.outgoing ? tr().you : item.author);

export function MessageCard({ item, onOpen, showChat = true }: { item: FeedItem; onOpen?: () => void; showChat?: boolean }) {
  const { t } = useI18n();
  return (
    <button
      onClick={onOpen}
      className="flex w-full gap-2.5 border-b border-zinc-800 px-3 py-2.5 text-left hover:bg-zinc-900 focus:bg-zinc-900 focus:outline-none"
    >
      <div className="relative mt-0.5 shrink-0 self-start">
        <Avatar accountId={item.accountId} id={item.authorId} name={item.author} size={34} />
        <span className="absolute -bottom-1 -right-1 rounded-full bg-zinc-950 p-px">
          <NetworkDot network={item.network} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-xs text-zinc-400">
          <span className={`truncate font-semibold ${item.outgoing ? 'text-sky-400' : 'text-zinc-100'}`}>{authorLabel(item)}</span>
          {showChat && item.chatType !== 'dm' && item.chatTitle !== item.author && <span className="truncate text-zinc-500">· {item.chatTitle}</span>}
          <span className="ml-auto shrink-0 tabular-nums">{timeLabel(item.ts)}</span>
        </div>
        {item.threadId && <div className="mt-0.5 text-[11px] text-zinc-500">{t.threadReply}</div>}
        {item.text && (
          <div className="mt-0.5 line-clamp-6 text-sm text-zinc-300 [overflow-wrap:anywhere]">
            <RichText item={item} inert />
            {item.editedAt && <span className="ml-1 text-xs text-zinc-500">({t.edited})</span>}
          </div>
        )}
        <Attachments item={item} compact />
        {item.replyCount ? <div className="mt-1 text-xs font-medium text-sky-400">💬 {repliesLabel(item.replyCount)}</div> : null}
      </div>
    </button>
  );
}
