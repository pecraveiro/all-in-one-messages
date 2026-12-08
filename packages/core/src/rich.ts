import type { Span } from './model.js';

// Helpers shared by the connectors' formatting translators.

type Flags = Omit<Span, 'text'>;

/** Plain text of formatted spans. */
export const plainText = (spans: Span[]) => spans.map((s) => s.text).join('');

/** Whether any span carries formatting (otherwise the plain text is enough). */
export const hasFormatting = (spans: Span[]) => spans.some((s) => Object.keys(s).length > 1);

/** Merges neighbours with the same formatting. */
export function compact(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    if (!s.text) continue;
    const prev = out[out.length - 1];
    if (prev && sameFlags(prev, s)) prev.text += s.text;
    else out.push({ ...s });
  }
  return out;
}

function sameFlags(a: Span, b: Span) {
  const ka = Object.keys(a).filter((k) => k !== 'text');
  const kb = Object.keys(b).filter((k) => k !== 'text');
  return ka.length === kb.length && ka.every((k) => a[k as keyof Span] === b[k as keyof Span]);
}

/** Only links that are safe to open from the UI. */
export const safeHref = (url: string) => (/^(https?:|mailto:|tg:)/i.test(url) ? url : undefined);

/** A formatting range over a text, in UTF-16 offsets (Telegram entities use these). */
export interface Range {
  offset: number;
  length: number;
  flags: Flags;
}

/** Splits text at every range boundary and applies the covering ranges' flags. */
export function spansFromRanges(text: string, ranges: Range[]): Span[] {
  if (!ranges.length) return [{ text }];
  const cuts = new Set([0, text.length]);
  for (const r of ranges) {
    cuts.add(Math.max(0, Math.min(text.length, r.offset)));
    cuts.add(Math.max(0, Math.min(text.length, r.offset + r.length)));
  }
  const points = [...cuts].sort((a, b) => a - b);
  const spans: Span[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [from, to] = [points[i], points[i + 1]];
    const span: Span = { text: text.slice(from, to) };
    for (const r of ranges) if (r.offset <= from && r.offset + r.length >= to) Object.assign(span, r.flags);
    spans.push(span);
  }
  return compact(spans);
}
