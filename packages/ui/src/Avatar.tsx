import { useState } from 'react';

const COLORS = ['#f43f5e', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#0ea5e9', '#6366f1', '#a855f7', '#ec4899'];

const initials = (name: string) =>
  name
    .replace(/^[@#🔒]+/u, '')
    .split(/[\s._-]+/)
    // Only words that start with a letter or digit: skips separators like "·" or "-".
    .filter((w) => /^[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => [...w][0]?.toUpperCase())
    .join('') || '?';

const colorOf = (key: string) => COLORS[[...key].reduce((h, c) => (h * 31 + c.codePointAt(0)!) >>> 0, 7) % COLORS.length];

/** Pictures that failed to load in this page, so they are not requested again. */
const missing = new Set<string>();

/** Profile picture from the network (via the core's cache), or coloured initials. */
export function Avatar({ accountId, id, name, size = 32 }: { accountId: string; id?: string; name: string; size?: number }) {
  const url = id ? `/api/avatars/${encodeURIComponent(accountId)}/${encodeURIComponent(id)}` : undefined;
  const [failed, setFailed] = useState(() => !url || missing.has(url));
  const style = { width: size, height: size, fontSize: Math.max(10, size * 0.38) };

  if (url && !failed) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        style={style}
        className="shrink-0 rounded-full bg-zinc-800 object-cover"
        onError={() => {
          missing.add(url);
          setFailed(true);
        }}
      />
    );
  }
  return (
    <span
      aria-hidden
      style={{ ...style, background: colorOf(id ?? name) }}
      className="flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white/95"
    >
      {initials(name)}
    </span>
  );
}
