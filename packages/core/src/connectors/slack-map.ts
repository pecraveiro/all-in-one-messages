import type { Attachment, Chat, ChatType, Message, Span } from '../model.js';
import { chatGlobalId, messageGlobalId } from '../model.js';
import { compact, hasFormatting, plainText, safeHref } from '../rich.js';
import { replaceEmoji } from './slack-emoji.js';

// Pure mapping from Slack Web API objects to the unified model.

export interface SlackFile {
  name?: string;
  title?: string;
  mimetype?: string;
  size?: number;
  mode?: string;
  url_private?: string;
  url_private_download?: string;
}

export interface SlackMessage {
  type?: string;
  subtype?: string;
  user?: string;
  username?: string;
  bot_profile?: { name?: string };
  text?: string;
  ts: string;
  edited?: { ts: string };
  files?: SlackFile[];
  thread_ts?: string;
  reply_count?: number;
  attachments?: SlackAttachment[];
}

/** Legacy attachments: shared/forwarded messages, link unfurls, bot cards. */
export interface SlackAttachment {
  is_share?: boolean;
  is_msg_unfurl?: boolean;
  author_name?: string;
  author_subname?: string;
  channel_name?: string;
  channel_id?: string;
  pretext?: string;
  title?: string;
  title_link?: string;
  text?: string;
  fallback?: string;
  fields?: { title?: string; value?: string }[];
  footer?: string;
  files?: SlackFile[];
}

export interface SlackConversation {
  id: string;
  name?: string;
  is_im?: boolean;
  is_mpim?: boolean;
  is_private?: boolean;
  user?: string;
}

/** Resolves a user id (or a conversation id, to its title) to a display name, from the connector's cache. */
export type NameOf = (userId: string) => string | undefined;

export const tsToMs = (ts: string) => Math.round(parseFloat(ts) * 1000);
export const msToTs = (ms: number) => (ms / 1000).toFixed(6);

export const conversationType = (c: SlackConversation): ChatType => (c.is_im ? 'dm' : c.is_mpim ? 'group' : 'channel');

export function conversationTitle(c: SlackConversation, nameOf: NameOf): string {
  if (c.is_im) return (c.user && nameOf(c.user)) || c.user || 'DM';
  // mpim names look like "mpdm-ana--bia--pedro-1".
  if (c.is_mpim && c.name) return c.name.replace(/^mpdm-/, '').replace(/-\d+$/, '').split('--').join(', ');
  return `${c.is_private ? '🔒' : '#'}${c.name ?? c.id}`;
}

export function mapConversation(accountId: string, c: SlackConversation, nameOf: NameOf): Chat {
  return {
    id: chatGlobalId(accountId, c.id),
    accountId,
    network: 'slack',
    title: conversationTitle(c, nameOf),
    type: conversationType(c),
    unread: 0,
    lastMessageAt: 0,
    ...(c.is_im && c.user ? { avatarId: c.user } : {}),
  };
}

/** User ids mentioned as <@U123> in a message, to resolve their names before mapping. */
export function mentionedUsers(text = ''): string[] {
  return [...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]);
}

/** Everyone a message's author and texts (forwarded ones included) refer to. */
export function usersIn(m: SlackMessage): string[] {
  const texts = [m.text, ...(m.attachments ?? []).flatMap((a) => [a.text, a.pretext, ...(a.fields ?? []).map((f) => f.value)])];
  return [...(m.user ? [m.user] : []), ...texts.flatMap((t) => mentionedUsers(t ?? ''))];
}

const decode = (t: string) => replaceEmoji(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** A <...> token: mention, channel, broadcast or link. */
function angleToken(inner: string, nameOf: NameOf): Span {
  const [target, label] = inner.split('|', 2);
  if (target.startsWith('@')) return { text: '@' + (label ?? nameOf(target.slice(1)) ?? target.slice(1)), mention: true };
  if (target.startsWith('#')) return { text: '#' + (label ?? target.slice(1)), mention: true };
  if (target.startsWith('!subteam^')) return { text: label ?? '@grupo', mention: true };
  if (target.startsWith('!')) return { text: '@' + (label ?? target.slice(1).split('^')[0]), mention: true };
  const href = safeHref(target);
  const text = decode(label ?? (target.startsWith('mailto:') ? target.slice(7) : target));
  return href ? { text, href } : { text };
}

// `code`, <token>, and *bold* / _italic_ / ~strike~ delimited at word edges
// (so snake_case and :emoji_names: are left alone).
const INLINE =
  /`([^`\n]+)`|<([^>\n]+)>|(?<![^\s(\[{"'“.,;:!?\-\/])([*_~])(?=\S)([^\n]*?\S)\3(?![^\s)\]}"'”.,;:!?\-\/])/g;
const EMPHASIS: Record<string, Omit<Span, 'text'>> = { '*': { b: true }, _: { i: true }, '~': { s: true } };

function parseInline(text: string, flags: Omit<Span, 'text'>, nameOf: NameOf): Span[] {
  const out: Span[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(INLINE))) {
    if (m.index > last) out.push({ ...flags, text: decode(text.slice(last, m.index)) });
    if (m[1] !== undefined) out.push({ ...flags, code: true, text: decode(m[1]) });
    else if (m[2] !== undefined) out.push({ ...flags, ...angleToken(m[2], nameOf) });
    else out.push(...parseInline(m[4], { ...flags, ...EMPHASIS[m[3]] }, nameOf));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ ...flags, text: decode(text.slice(last)) });
  return out;
}

/** Slack mrkdwn (as the API sends it, with &lt; &gt; &amp; escaped) as formatted spans. */
export function parseMrkdwn(text: string, nameOf: NameOf): Span[] {
  const spans: Span[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, n) => {
    // Odd parts sit between ``` fences (an unclosed fence is plain text).
    if (n % 2 === 1 && n < parts.length - 1) {
      spans.push({ text: decode(part.replace(/^\n/, '').replace(/<([^>\n]+)>/g, (_, t: string) => angleToken(t, nameOf).text)), pre: true });
      return;
    }
    let quoteRest = false;
    part.split('\n').forEach((line, i, lines) => {
      const nl = i < lines.length - 1 ? '\n' : '';
      if (line.startsWith('&gt;&gt;&gt;')) {
        quoteRest = true;
        line = line.slice(12).replace(/^ /, '');
      }
      const quoted = quoteRest || line.startsWith('&gt;');
      if (quoted && !quoteRest) line = line.replace(/^&gt; ?/, '');
      spans.push(...parseInline(line, quoted ? { quote: true } : {}, nameOf));
      if (nl) spans.push(quoted ? { text: nl, quote: true } : { text: nl });
    });
  });
  return compact(spans);
}

const quoted = (spans: Span[]): Span[] => spans.map((s) => (s.pre ? s : { ...s, quote: true }));

/**
 * A forwarded/shared message or bot card as quoted spans, headed by who wrote
 * it and where ("↪ warehouse-agent em #dev-team").
 */
export function attachmentSpans(a: SlackAttachment, nameOf: NameOf): Span[] {
  const out: Span[] = [];
  const line = (spans: Span[]) => {
    if (out.length) out.push({ text: '\n', quote: true });
    out.push(...spans);
  };
  if (a.is_share || a.is_msg_unfurl) {
    const who = a.author_name ?? a.author_subname ?? 'mensagem';
    const channel = a.channel_name ? `#${a.channel_name}` : a.channel_id && nameOf(a.channel_id);
    const where = channel ? ` em ${channel}` : '';
    line([{ text: `↪ ${who}`, b: true, quote: true }, ...(where ? [{ text: where, quote: true } as Span] : [])]);
  } else if (a.pretext) {
    out.push(...parseMrkdwn(a.pretext, nameOf), { text: '\n' });
  }
  if (a.title) line([{ text: decodeText(a.title), b: true, quote: true, ...(a.title_link && safeHref(a.title_link) ? { href: a.title_link } : {}) }]);
  const body = a.text ?? (a.fields?.length || a.title ? undefined : a.fallback);
  if (body) line(quoted(parseMrkdwn(body, nameOf)));
  for (const f of a.fields ?? []) {
    line([...(f.title ? [{ text: `${decodeText(f.title)}: `, b: true, quote: true } as Span] : []), ...quoted(parseMrkdwn(f.value ?? '', nameOf))]);
  }
  // A share's footer is just "Conversa no Slack"; bot cards use it for real info.
  if (a.footer && !a.is_share && !a.is_msg_unfurl) line([{ text: decodeText(a.footer), quote: true }]);
  return out;
}

const decodeText = (t: string) => decode(t);

/** Slack mrkdwn as plain readable text. */
export const mrkdwnToText = (text: string, nameOf: NameOf) => plainText(parseMrkdwn(text, nameOf));

const kindOf = (mime = ''): Attachment['kind'] =>
  /^image\/(jpeg|png|gif|webp)$/.test(mime)
    ? 'image'
    : mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
        ? 'audio'
        : 'file';

export function mapFiles(files: SlackFile[] = []): Attachment[] {
  return files
    .filter((f) => f.mode !== 'tombstone' && f.mode !== 'hidden_by_limit' && (f.url_private_download || f.url_private))
    .map((f) => {
      const a: Attachment = { kind: kindOf(f.mimetype), ref: f.url_private_download ?? f.url_private };
      const name = f.name ?? f.title;
      if (name) a.name = name;
      if (f.mimetype) a.mime = f.mimetype;
      if (f.size !== undefined) a.size = f.size;
      return a;
    });
}

export function mapSlackMessage(accountId: string, channel: string, m: SlackMessage, me: string | undefined, nameOf: NameOf): Message {
  const chatId = chatGlobalId(accountId, channel);
  const spans = parseMrkdwn(m.text ?? '', nameOf);
  for (const a of m.attachments ?? []) {
    const extra = attachmentSpans(a, nameOf);
    if (!extra.length) continue;
    if (spans.length) spans.push({ text: '\n' });
    spans.push(...extra);
  }
  const outgoing = Boolean(me && m.user === me);
  const author = outgoing
    ? 'Você'
    : m.user
      ? nameOf(m.user) ?? m.user
      : m.username ?? m.bot_profile?.name ?? 'Bot';
  return {
    id: messageGlobalId(chatId, m.ts),
    chatId,
    accountId,
    network: 'slack',
    author,
    text: plainText(compact(spans)),
    attachments: [...mapFiles(m.files), ...(m.attachments ?? []).flatMap((a) => mapFiles(a.files))],
    ts: tsToMs(m.ts),
    outgoing,
    ...(m.edited ? { editedAt: tsToMs(m.edited.ts) } : {}),
    ...(hasFormatting(spans) ? { rich: compact(spans) } : {}),
    ...(m.user ? { authorId: m.user } : {}),
    // Replies live in their thread; "also send to channel" ones stay in the channel too.
    ...(m.thread_ts && m.thread_ts !== m.ts && m.subtype !== 'thread_broadcast'
      ? { threadId: messageGlobalId(chatId, m.thread_ts) }
      : {}),
    ...(m.reply_count && m.thread_ts === m.ts ? { replyCount: m.reply_count } : {}),
  };
}

const BROADCASTS: Record<string, string> = { here: '<!here>', channel: '<!channel>', everyone: '<!everyone>' };

/**
 * Turns typed "@name" into Slack mentions (<@U123>) so the person is notified;
 * Slack only links mentions written in that form. Matches handles, display and
 * real names (longest first, case-insensitive). Also escapes &, < and >, which
 * Slack reserves for its own markup.
 */
export function encodeMentions(text: string, people: { id: string; handle: string; name: string }[]): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const keys: [string, string][] = Object.entries(BROADCASTS);
  for (const p of people) {
    for (const k of new Set([p.handle, p.name].filter(Boolean))) keys.push([k.toLowerCase(), `<@${p.id}>`]);
  }
  keys.sort((a, b) => b[0].length - a[0].length);

  let out = '';
  let i = 0;
  while (i < escaped.length) {
    const ch = escaped[i];
    const atWordStart = i === 0 || /[\s(\[{"'“]/.test(escaped[i - 1]);
    if (ch === '@' && atWordStart) {
      const rest = escaped.slice(i + 1).toLowerCase();
      const hit = keys.find(([k]) => rest.startsWith(k) && !/[\p{L}\p{N}_.-]/u.test(rest[k.length] ?? ''));
      if (hit) {
        out += hit[1];
        i += 1 + hit[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}
