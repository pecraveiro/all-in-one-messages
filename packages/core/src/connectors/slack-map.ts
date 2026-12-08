import type { Attachment, Chat, ChatType, Message } from '../model.js';
import { chatGlobalId, messageGlobalId } from '../model.js';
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
}

export interface SlackConversation {
  id: string;
  name?: string;
  is_im?: boolean;
  is_mpim?: boolean;
  is_private?: boolean;
  user?: string;
}

/** Resolves a user id to a display name (from the connector's cache). */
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
  };
}

/** User ids mentioned as <@U123> in a message, to resolve their names before mapping. */
export function mentionedUsers(text = ''): string[] {
  return [...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((m) => m[1]);
}

/** Turns Slack mrkdwn tokens (<@U1>, <#C1|geral>, <url|label>) into plain readable text. */
export function mrkdwnToText(text: string, nameOf: NameOf): string {
  const out = text.replace(/<([^>]+)>/g, (_, inner: string) => {
    const [target, label] = inner.split('|', 2);
    if (target.startsWith('@')) return '@' + (label ?? nameOf(target.slice(1)) ?? target.slice(1));
    if (target.startsWith('#')) return '#' + (label ?? target.slice(1));
    if (target.startsWith('!subteam^')) return label ?? '@grupo';
    if (target.startsWith('!')) return '@' + (label ?? target.slice(1).split('^')[0]);
    if (target.startsWith('mailto:')) return label ?? target.slice(7);
    return label && label !== target ? `${label} (${target})` : target;
  });
  return replaceEmoji(out).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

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
    text: mrkdwnToText(m.text ?? '', nameOf),
    attachments: mapFiles(m.files),
    ts: tsToMs(m.ts),
    outgoing,
    ...(m.edited ? { editedAt: tsToMs(m.edited.ts) } : {}),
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
