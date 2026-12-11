import type { FeedItem } from '../api';
import { useI18n } from '../i18n';

const mediaUrl = (messageId: string, download = false) =>
  `/api/media/${encodeURIComponent(messageId)}${download ? '?download=1' : ''}`;

const INLINE_IMAGE = /^image\/(jpeg|png|gif|webp)$/;
const INLINE_VIDEO = /^video\/(mp4|webm)$/;
/** Larger videos get a download link instead of a player. */
const MAX_INLINE_VIDEO = 50 * 1024 * 1024;

export function formatSize(bytes?: number) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Renders a message's attachments; `compact` for column cards, larger in the thread. */
export function Attachments({ item, compact }: { item: FeedItem; compact?: boolean }) {
  const { t } = useI18n();
  const LABEL = t.attachment;
  const att = item.attachments[0];
  if (!att) return null;
  const mime = att.mime ?? '';

  if ((att.kind === 'image' || att.kind === 'sticker') && (att.kind === 'image' || INLINE_IMAGE.test(mime))) {
    const img = (
      <img
        src={mediaUrl(item.id)}
        alt={att.name ?? LABEL[att.kind]}
        loading="lazy"
        className={`mt-1.5 rounded-md bg-zinc-800 object-contain ${
          att.kind === 'sticker' ? 'max-h-28' : compact ? 'max-h-40 max-w-full' : 'max-h-80 max-w-full'
        }`}
      />
    );
    // In columns the whole card is a button (opens the chat); open the full image only in the thread.
    return compact ? (
      img
    ) : (
      <a href={mediaUrl(item.id)} target="_blank" rel="noreferrer" title={t.openFullSize}>
        {img}
      </a>
    );
  }

  if (att.kind === 'audio' && !compact) {
    return <audio controls preload="none" src={mediaUrl(item.id)} className="mt-1.5 h-9 w-64 max-w-full" />;
  }

  if (att.kind === 'video' && !compact && INLINE_VIDEO.test(mime) && (att.size ?? 0) <= MAX_INLINE_VIDEO) {
    return <video controls preload="none" src={mediaUrl(item.id)} className="mt-1.5 max-h-80 max-w-full rounded-md bg-black" />;
  }

  const label = att.name ?? LABEL[att.kind];
  const size = formatSize(att.size);
  const chip = (
    <span className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300">
      <span aria-hidden>📎</span>
      <span className="truncate">{label}</span>
      {size && <span className="shrink-0 text-zinc-500">{size}</span>}
    </span>
  );
  return compact ? (
    chip
  ) : (
    <a href={mediaUrl(item.id, true)} title={t.download} className="block hover:opacity-80">
      {chip}
    </a>
  );
}
