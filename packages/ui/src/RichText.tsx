import type { ReactNode } from 'react';
import type { FeedItem } from './api';

type Span = NonNullable<FeedItem['rich']>[number];

const SAFE_HREF = /^(https?:|mailto:|tg:)/i;

/** One run of inline text with its marks. Links are plain spans when `inert` (e.g. inside a button). */
function Inline({ span, inert, accent }: { span: Span; inert?: boolean; accent?: boolean }) {
  const linkColor = accent ? 'text-white underline decoration-white/50' : 'text-sky-400 underline decoration-sky-400/40';
  let node: ReactNode = span.text;
  if (span.code) node = <code className="rounded border border-zinc-700 bg-zinc-950/60 px-1 py-px font-mono text-[0.85em] text-amber-300">{node}</code>;
  if (span.b) node = <strong className="font-semibold">{node}</strong>;
  if (span.i) node = <em>{node}</em>;
  if (span.s) node = <s>{node}</s>;
  if (span.u) node = <u>{node}</u>;
  if (span.mention) node = <span className={`rounded px-0.5 ${accent ? 'bg-white/20 text-white' : 'bg-sky-500/15 text-sky-300'}`}>{node}</span>;
  if (span.href && SAFE_HREF.test(span.href)) {
    node = inert ? (
      <span className={linkColor}>{node}</span>
    ) : (
      <a href={span.href} target="_blank" rel="noopener noreferrer" className={`${linkColor} hover:decoration-current`}>
        {node}
      </a>
    );
  }
  return <>{node}</>;
}

/**
 * Renders a message's formatted spans (bold, italic, code, links, quotes, code
 * blocks) built by the core from each network's own formatting. Falls back to
 * the plain text. Never uses innerHTML.
 */
export function RichText({
  item,
  inert,
  accent,
  className = '',
}: {
  item: Pick<FeedItem, 'text' | 'rich'>;
  inert?: boolean;
  /** On a coloured (outgoing) bubble: links and mentions in white. */
  accent?: boolean;
  className?: string;
}) {
  const spans = item.rich;
  if (!spans?.length) return <span className={`whitespace-pre-wrap break-words ${className}`}>{item.text}</span>;

  // Group consecutive code-block / quote spans so they render as blocks.
  const groups: { kind: 'pre' | 'quote' | 'inline'; spans: Span[] }[] = [];
  for (const s of spans) {
    const kind = s.pre ? 'pre' : s.quote ? 'quote' : 'inline';
    const last = groups[groups.length - 1];
    if (last && last.kind === kind) last.spans.push(s);
    else groups.push({ kind, spans: [s] });
  }

  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {groups.map((g, i) => {
        if (g.kind === 'pre') {
          return (
            <pre key={i} className="scroll-thin my-1 overflow-x-auto rounded-md border border-zinc-700 bg-zinc-950/70 p-2 font-mono text-xs text-zinc-200">
              {g.spans.map((s) => s.text).join('').replace(/\n$/, '')}
            </pre>
          );
        }
        const inner = g.spans.map((s, j) => <Inline key={j} span={s} inert={inert} accent={accent} />);
        if (g.kind === 'quote') {
          return (
            <span key={i} className="my-0.5 block border-l-2 border-zinc-500 pl-2 text-zinc-300">
              {inner}
            </span>
          );
        }
        return <span key={i}>{inner}</span>;
      })}
    </span>
  );
}
