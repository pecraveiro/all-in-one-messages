import type { Attachment, Chat, ChatType, Message, Span } from '../model.js';
import { chatGlobalId, messageGlobalId } from '../model.js';
import { hasFormatting, safeHref, spansFromRanges, type Range } from '../rich.js';

const withRich = (rich: Span[] | undefined) => (rich ? { rich } : {});

// Pure mapping from GramJS objects to the unified model. Typed structurally
// (only the fields we read) so tests can feed plain objects.

interface BigIntLike {
  toString(): string;
}

export interface TgEntityLike {
  className?: string;
  firstName?: string | null;
  lastName?: string | null;
  username?: string | null;
  title?: string;
}

export interface TgDialogLike {
  id?: BigIntLike;
  title?: string;
  name?: string;
  isUser: boolean;
  isGroup: boolean;
  isChannel: boolean;
  unreadCount: number;
  date: number;
}

export interface TgEntityRange {
  className: string;
  offset: number;
  length: number;
  url?: string;
}

export interface TgMessageLike {
  id: number;
  chatId?: BigIntLike;
  message?: string;
  entities?: TgEntityRange[] | null;
  senderId?: BigIntLike | null;
  date: number;
  editDate?: number | null;
  editHide?: boolean | null;
  out?: boolean;
  sender?: TgEntityLike;
  media?: { className?: string };
  photo?: unknown;
  video?: unknown;
  audio?: unknown;
  voice?: unknown;
  sticker?: unknown;
  document?: {
    mimeType?: string;
    size?: BigIntLike | number;
    attributes?: { className?: string; fileName?: string }[];
  };
}

const INLINE_IMAGE = /^image\/(jpeg|png|gif|webp)$/;

export const dialogType = (d: Pick<TgDialogLike, 'isUser' | 'isGroup'>): ChatType =>
  d.isUser ? 'dm' : d.isGroup ? 'group' : 'channel';

export function mapDialog(accountId: string, d: TgDialogLike): Chat {
  return {
    id: chatGlobalId(accountId, String(d.id)),
    accountId,
    network: 'telegram',
    title: d.title || d.name || 'Sem nome',
    type: dialogType(d),
    unread: d.unreadCount ?? 0,
    lastMessageAt: (d.date ?? 0) * 1000,
    avatarId: String(d.id),
  };
}

export function entityName(e?: TgEntityLike): string {
  if (!e) return 'Desconhecido';
  if (e.title) return e.title;
  const full = [e.firstName, e.lastName].filter(Boolean).join(' ');
  return full || (e.username ? `@${e.username}` : 'Desconhecido');
}

export function mapAttachments(m: TgMessageLike): Attachment[] {
  if (!m.media || m.media.className === 'MessageMediaEmpty' || m.media.className === 'MessageMediaWebPage') return [];
  if (m.photo) return [{ kind: 'image', mime: 'image/jpeg' }];

  const doc = m.document;
  const meta = (kind: Attachment['kind']): Attachment => {
    const a: Attachment = { kind };
    const name = doc?.attributes?.find((x) => x.className === 'DocumentAttributeFilename')?.fileName;
    if (name) a.name = name;
    if (doc?.mimeType) a.mime = doc.mimeType;
    if (doc?.size !== undefined) a.size = Number(doc.size.toString());
    return a;
  };
  if (m.sticker) return [meta('sticker')];
  if (m.video) return [meta('video')];
  if (m.voice || m.audio) return [meta('audio')];
  // Pictures sent "as a file" still show inline when they are a plain image type.
  if (doc) return [meta(doc.mimeType && INLINE_IMAGE.test(doc.mimeType) ? 'image' : 'file')];
  return [{ kind: 'other' }];
}

const ENTITY_FLAGS: Record<string, Range['flags']> = {
  MessageEntityBold: { b: true },
  MessageEntityItalic: { i: true },
  MessageEntityUnderline: { u: true },
  MessageEntityStrike: { s: true },
  MessageEntityCode: { code: true },
  MessageEntityPre: { pre: true },
  MessageEntityBlockquote: { quote: true },
  MessageEntityMention: { mention: true },
  MessageEntityMentionName: { mention: true },
  MessageEntityHashtag: { mention: true },
};

/** Telegram formatting entities as spans (undefined when there is none). */
export function mapEntities(text: string, entities: TgEntityRange[] | null | undefined): Span[] | undefined {
  if (!text || !entities?.length) return undefined;
  const ranges: Range[] = [];
  for (const e of entities) {
    let flags = ENTITY_FLAGS[e.className];
    if (e.className === 'MessageEntityTextUrl' && e.url) flags = { href: safeHref(e.url) };
    if (e.className === 'MessageEntityUrl') {
      const url = text.slice(e.offset, e.offset + e.length);
      flags = { href: safeHref(/^[a-z]+:/i.test(url) ? url : `https://${url}`) };
    }
    if (e.className === 'MessageEntityEmail') flags = { href: `mailto:${text.slice(e.offset, e.offset + e.length)}` };
    if (flags && Object.values(flags).some(Boolean)) ranges.push({ offset: e.offset, length: e.length, flags });
  }
  const spans = spansFromRanges(text, ranges);
  return hasFormatting(spans) ? spans : undefined;
}

export function mapMessage(accountId: string, m: TgMessageLike, chatNativeId = String(m.chatId)): Message {
  const chatId = chatGlobalId(accountId, chatNativeId);
  return {
    id: messageGlobalId(chatId, String(m.id)),
    chatId,
    accountId,
    network: 'telegram',
    author: m.out ? 'Você' : entityName(m.sender),
    text: m.message ?? '',
    attachments: mapAttachments(m),
    ts: m.date * 1000,
    outgoing: Boolean(m.out),
    ...(m.editDate && !m.editHide ? { editedAt: m.editDate * 1000 } : {}),
    ...withRich(mapEntities(m.message ?? '', m.entities)),
    ...(m.senderId ? { authorId: String(m.senderId) } : {}),
  };
}
