import { normalizeMessageContent, type proto, type WAMessage } from 'baileys';
import { chatGlobalId, messageGlobalId, type Attachment, type ChatType, type Message, type Person, type Span } from '../model.js';
import { compact, hasFormatting, plainText, safeHref } from '../rich.js';

/** Name for a jid (person or group), if known. */
export type NameOf = (jid: string) => string | undefined;

// WhatsApp formatting: *bold*, _italic_, ~strike~, `code` and ```mono```,
// delimited at word edges like the app does; bare links are clickable.
const INLINE =
  /`([^`\n]+)`|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'"])|(@\d{5,20})\b|(?<![^\s(\[{"'“.,;:!?\-\/])([*_~])(?=\S)([^\n]*?\S)\4(?![^\s)\]}"'”.,;:!?\-\/])/g;
const EMPHASIS: Record<string, Omit<Span, 'text'>> = { '*': { b: true }, _: { i: true }, '~': { s: true } };

/** "@5511999999999" (as mentions travel) shown with the person's name. */
type MentionName = (digits: string) => string | undefined;

function parseInline(text: string, flags: Omit<Span, 'text'>, mention: MentionName): Span[] {
  const out: Span[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(INLINE))) {
    if (m.index > last) out.push({ ...flags, text: text.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ ...flags, code: true, text: m[1] });
    else if (m[2] !== undefined) out.push({ ...flags, text: m[2], href: safeHref(m[2]) });
    else if (m[3] !== undefined) {
      const name = mention(m[3].slice(1));
      out.push(name ? { ...flags, text: `@${name}`, mention: true } : { ...flags, text: m[3] });
    } else out.push(...parseInline(m[5], { ...flags, ...EMPHASIS[m[4]] }, mention));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ ...flags, text: text.slice(last) });
  return out;
}

/** WhatsApp-formatted text as spans. */
export function parseWaText(text: string, mention: MentionName = () => undefined): Span[] {
  const spans: Span[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, n) => {
    if (n % 2 === 1 && n < parts.length - 1) {
      spans.push({ text: part.replace(/^\n/, ''), pre: true });
      return;
    }
    part.split('\n').forEach((line, i, lines) => {
      const quoted = /^> /.test(line);
      spans.push(...parseInline(quoted ? line.slice(2) : line, quoted ? { quote: true } : {}, mention));
      if (i < lines.length - 1) spans.push(quoted ? { text: '\n', quote: true } : { text: '\n' });
    });
  });
  return compact(spans);
}

export const isGroupJid = (jid: string) => jid.endsWith('@g.us');
/** Jids that are not conversations to show: status updates, broadcast lists, channels. */
export const isIgnoredJid = (jid: string) =>
  jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter') || jid.endsWith('@call');

export const chatTypeOf = (jid: string): ChatType => (isGroupJid(jid) ? 'group' : 'dm');

/** The user part of a jid: the phone number (or LID) without server or device. */
export const userOf = (jid: string) => jid.split('@')[0].split(':')[0];

/** "+55 11 99999-9999"-ish label for a number nobody named. */
export const phoneLabel = (jid: string) => (jid.endsWith('@s.whatsapp.net') ? `+${userOf(jid)}` : 'Contato');

const millis = (ts: WAMessage['messageTimestamp']) => (ts == null ? 0 : Number(ts) * 1000);

type Content = proto.IMessage;

/** The media part of a message, as an attachment. */
export function attachmentOf(c: Content): Attachment | undefined {
  const size = (n: unknown) => (n == null ? undefined : Number(n));
  if (c.imageMessage) return { kind: 'image', mime: c.imageMessage.mimetype ?? 'image/jpeg', size: size(c.imageMessage.fileLength) };
  if (c.videoMessage) return { kind: 'video', mime: c.videoMessage.mimetype ?? 'video/mp4', size: size(c.videoMessage.fileLength) };
  if (c.audioMessage) return { kind: 'audio', mime: c.audioMessage.mimetype?.split(';')[0] ?? 'audio/ogg', size: size(c.audioMessage.fileLength) };
  if (c.stickerMessage) return { kind: 'sticker', mime: c.stickerMessage.mimetype ?? 'image/webp', size: size(c.stickerMessage.fileLength) };
  if (c.documentMessage) {
    const d = c.documentMessage;
    return { kind: 'file', mime: d.mimetype ?? 'application/octet-stream', name: d.fileName ?? d.title ?? undefined, size: size(d.fileLength) };
  }
  return undefined;
}

/** Text (or caption) of a message's content. */
export function textOf(c: Content): string {
  return (
    c.conversation ??
    c.extendedTextMessage?.text ??
    c.imageMessage?.caption ??
    c.videoMessage?.caption ??
    c.documentMessage?.caption ??
    (c.contactMessage ? `👤 ${c.contactMessage.displayName ?? 'Contato'}` : undefined) ??
    (c.locationMessage ? `📍 ${c.locationMessage.name ?? c.locationMessage.address ?? 'Localização'}` : undefined) ??
    (c.pollCreationMessage ?? c.pollCreationMessageV3 ? `📊 ${(c.pollCreationMessage ?? c.pollCreationMessageV3)!.name ?? 'Enquete'}` : undefined) ??
    ''
  );
}

const contextOf = (c: Content): proto.IContextInfo | undefined =>
  c.extendedTextMessage?.contextInfo ??
  c.imageMessage?.contextInfo ??
  c.videoMessage?.contextInfo ??
  c.documentMessage?.contextInfo ??
  c.audioMessage?.contextInfo ??
  c.stickerMessage?.contextInfo ??
  undefined;

export interface MapContext {
  accountId: string;
  /** The chat this message belongs to (canonical jid). */
  chatJid: string;
  /** Who sent it (canonical jid), for incoming group messages. */
  senderJid?: string;
  nameOf: NameOf;
  /** The phone-number jid for a LID, when known. */
  canon?: (jid: string) => string;
}

/**
 * Maps a stored/received WhatsApp message. Returns undefined for things that
 * are not shown as messages (protocol messages, reactions, group events,
 * key distribution).
 */
export function mapWaMessage(m: WAMessage, ctx: MapContext): Message | undefined {
  const content = normalizeMessageContent(m.message);
  if (!content || !m.key?.id || content.protocolMessage || content.reactionMessage) return undefined;
  const att = attachmentOf(content);
  const body = textOf(content);
  if (!body && !att) return undefined;

  const mentionName = (digits: string) => {
    const jid = (contextOf(content)?.mentionedJid ?? []).find((j) => userOf(j) === digits);
    const named = ctx.nameOf(jid ?? `${digits}@s.whatsapp.net`) ?? (jid ? ctx.nameOf(jid) : undefined);
    if (named || !jid || !ctx.canon) return named;
    // Not in the address book: at least the number instead of an anonymous LID.
    const label = phoneLabel(ctx.canon(jid));
    return label.startsWith('+') ? label : undefined;
  };
  const spans: Span[] = [];
  const context = contextOf(content);
  if (context?.isForwarded) spans.push({ text: '↪ Encaminhada\n', i: true });
  const quotedContent = normalizeMessageContent(context?.quotedMessage);
  if (quotedContent) {
    const who = context?.participant ? ctx.nameOf(context.participant) ?? phoneLabel(context.participant) : undefined;
    const q = textOf(quotedContent) || (attachmentOf(quotedContent) ? '📎 Anexo' : '');
    const line = q.replace(/\s+/g, ' ').slice(0, 160);
    spans.push({ text: who ? `${who}: ${line}` : line, quote: true }, { text: '\n' });
  }
  spans.push(...parseWaText(body, mentionName));
  const rich = compact(spans);

  const outgoing = Boolean(m.key.fromMe);
  const chatId = chatGlobalId(ctx.accountId, ctx.chatJid);
  const sender = outgoing ? undefined : ctx.senderJid ?? ctx.chatJid;
  const author = outgoing ? 'Você' : (sender && ctx.nameOf(sender)) || m.pushName || (sender ? phoneLabel(sender) : 'Contato');
  return {
    id: messageGlobalId(chatId, m.key.id),
    chatId,
    accountId: ctx.accountId,
    network: 'whatsapp',
    author,
    text: plainText(rich),
    attachments: att ? [att] : [],
    ts: millis(m.messageTimestamp),
    outgoing,
    ...(hasFormatting(rich) ? { rich } : {}),
    ...(sender ? { authorId: sender } : {}),
  };
}

/**
 * Turns "@Name" mentions typed in the UI into WhatsApp's "@<number>" form,
 * returning the jids to tag. Longest names first, so "@Ana Paula" beats "@Ana".
 */
export function encodeWaMentions(text: string, people: Person[]): { text: string; mentions: string[] } {
  const mentions = new Set<string>();
  const keys = people
    .flatMap((p) => [p.name, p.handle].filter(Boolean).map((k) => ({ k, p })))
    .sort((a, b) => b.k.length - a.k.length);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '@' && (i === 0 || /[\s(]/.test(text[i - 1]))) {
      const rest = text.slice(i + 1).toLowerCase();
      const hit = keys.find(({ k }) => rest.startsWith(k.toLowerCase()) && !/[\p{L}\p{N}_]/u.test(rest[k.length] ?? ''));
      if (hit) {
        out += `@${userOf(hit.p.id)}`;
        mentions.add(hit.p.id);
        i += hit.k.length;
        continue;
      }
    }
    out += text[i];
  }
  return { text: out, mentions: [...mentions] };
}
