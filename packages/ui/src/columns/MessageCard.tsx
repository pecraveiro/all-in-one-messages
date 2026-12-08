import type { FeedItem } from '../api';
import { NetworkIcon } from '../icons';
import { Attachments } from './Attachments';
import { RichText } from '../RichText';

export const timeLabel = (ts: number) => {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'agora';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min`;
  if (diff < 86_400_000) return new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};

export function NetworkDot({ network }: { network: FeedItem['network'] }) {
  return <NetworkIcon network={network} size={14} />;
}

export function MessageCard({ item, onOpen, showChat = true }: { item: FeedItem; onOpen?: () => void; showChat?: boolean }) {
  return (
    <button
      onClick={onOpen}
      className="block w-full border-b border-zinc-800 px-3 py-2.5 text-left hover:bg-zinc-900 focus:bg-zinc-900 focus:outline-none"
    >
      <div className="flex items-center gap-2 text-xs text-zinc-400">
        <NetworkDot network={item.network} />
        {showChat && <span className="truncate font-medium text-zinc-300">{item.chatTitle}</span>}
        <span className="ml-auto shrink-0 tabular-nums">{timeLabel(item.ts)}</span>
      </div>
      <div className="mt-1 text-sm break-words">
        <span className={item.outgoing ? 'font-semibold text-sky-400' : 'font-semibold text-zinc-100'}>{item.author}</span>
        {item.text && (
          <span className="text-zinc-300">
            : <RichText item={item} inert />
          </span>
        )}
        {item.editedAt && <span className="ml-1 text-xs text-zinc-500">(editada)</span>}
      </div>
      <Attachments item={item} compact />
    </button>
  );
}
