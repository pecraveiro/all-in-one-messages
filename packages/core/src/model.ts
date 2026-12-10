// Unified data model shared by the core and the UI.
// Every connector maps its network's objects into these shapes; the UI never
// knows which network a message came from beyond the `network` tag.

export type Network = 'telegram' | 'slack' | 'whatsapp' | 'demo';

export type ChatType = 'dm' | 'group' | 'channel';

export interface Account {
  /** Global id, e.g. "telegram:123456". */
  id: string;
  network: Network;
  /** Human label: phone, workspace name, etc. */
  label: string;
  status: 'connecting' | 'login' | 'connected' | 'disconnected' | 'error';
  error?: string;
  /** Present while status is 'login': what the connector is waiting for. */
  login?: LoginPrompt;
}

export interface LoginPrompt {
  /** qr/pairing: WhatsApp links a device by scanning a QR code or typing a pairing code on the phone. */
  step: 'phone' | 'code' | 'password' | 'qr' | 'pairing';
  /** e.g. the 2FA password hint. */
  hint?: string;
  /** Error from the previous attempt (wrong code, etc.). */
  error?: string;
  /** Phone number the code was sent to (code step), so the user can spot a typo. */
  phone?: string;
  /** QR code contents to render (qr step). */
  qr?: string;
  /** Code to type on the phone (pairing step). */
  code?: string;
}

export interface Chat {
  /** Global id: `${accountId}/${nativeId}`. */
  id: string;
  accountId: string;
  network: Network;
  title: string;
  type: ChatType;
  unread: number;
  /** Epoch millis of the latest message, 0 if none. */
  lastMessageAt: number;
  /** Network id whose profile picture represents the chat (a DM's person, a group's photo). */
  avatarId?: string;
  /** Latest top-level message, for chat lists (only when asked for). */
  preview?: { author: string; text: string; outgoing: boolean };
}

export interface Attachment {
  kind: 'image' | 'video' | 'audio' | 'file' | 'sticker' | 'other';
  name?: string;
  mime?: string;
  /** Bytes. */
  size?: number;
  /** Connector-private locator for downloading (e.g. Slack's url_private). Useless without the account's token. */
  ref?: string;
}

/**
 * A run of formatted text. Every network's formatting (Slack mrkdwn, Telegram
 * entities) is translated to a list of these, which the UI renders.
 */
export interface Span {
  text: string;
  b?: true;
  i?: true;
  s?: true;
  u?: true;
  code?: true;
  /** Multi-line code block. */
  pre?: true;
  quote?: true;
  /** An @mention or #channel. */
  mention?: true;
  href?: string;
}

export interface Message {
  /** Global id: `${chatId}/${nativeId}`. */
  id: string;
  chatId: string;
  accountId: string;
  network: Network;
  author: string;
  text: string;
  attachments: Attachment[];
  /** Epoch millis. */
  ts: number;
  /** Sent by the account owner. */
  outgoing: boolean;
  /** Epoch millis of the last edit, if edited. */
  editedAt?: number;
  /** Formatted version of `text`, when the message has any formatting. */
  rich?: Span[];
  /** Network id of the author, for their profile picture. */
  authorId?: string;
  /** On a thread reply: global id of the message that started the thread. */
  threadId?: string;
  /** On a message that started a thread: how many replies it has. */
  replyCount?: number;
}

/** A message joined with the chat it belongs to, as shown in columns. */
export interface FeedItem extends Message {
  chatTitle: string;
  chatType: ChatType;
}

export type ColumnKind = 'feed' | 'unread' | 'chat';

export interface ColumnFilter {
  network?: Network;
  chatType?: ChatType;
  chatId?: string;
}

export interface Column {
  id: string;
  kind: ColumnKind;
  title: string;
  filter: ColumnFilter;
}

/** Events pushed from the core to the UI over the WebSocket. */
/** Someone who can be @mentioned in an account (for the composer's autocomplete). */
export interface Person {
  id: string;
  /** What to type after "@" (Slack's username). */
  handle: string;
  /** Display or real name. */
  name: string;
  bot?: boolean;
}

export type ServerEvent =
  | { type: 'message'; item: FeedItem }
  | { type: 'chat'; chat: Chat }
  | { type: 'message-updated'; item: FeedItem }
  | { type: 'messages-deleted'; ids: string[] }
  /** The user left or deleted the chat: drop it and its messages. */
  | { type: 'chat-removed'; chatId: string }
  | { type: 'account'; account: Account }
  /** An account finished loading its chats and history: columns should refetch. */
  | { type: 'synced'; accountId: string };

export const chatGlobalId = (accountId: string, nativeId: string) => `${accountId}/${nativeId}`;
export const messageGlobalId = (chatId: string, nativeId: string) => `${chatId}/${nativeId}`;
