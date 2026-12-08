import type { Account, Attachment, Chat, Message, Person } from '../model.js';

export interface MediaFile {
  data: Buffer;
  mime: string;
  name?: string;
}

export interface OutgoingFile {
  data: Buffer;
  name: string;
  mime: string;
}

export interface ConnectorEvents {
  message: (message: Message) => void;
  /** An edit: text/attachments changed; author and ts are kept from the stored copy. */
  messageUpdated: (message: Message) => void;
  /**
   * Global ids of deleted messages. May include ids that were never stored
   * (Telegram omits the chat for some deletions), which the store ignores.
   */
  messagesDeleted: (ids: string[]) => void;
  chat: (chat: Chat) => void;
  /** The user left or deleted a chat (global id). */
  chatRemoved: (chatId: string) => void;
  status: (account: Account) => void;
}

/**
 * Contract every network integration implements. Connectors produce objects
 * already in the unified model (global ids built with chatGlobalId /
 * messageGlobalId) so the hub can store and broadcast them as-is.
 */
export interface Connector {
  readonly account: Account;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  listChats(): Promise<Chat[]>;
  /** Messages older than `before` (epoch millis), newest first. */
  getMessages(chatId: string, opts?: { before?: number; limit?: number }): Promise<Message[]>;
  /** Sends text; with threadId (a message's global id) the reply goes into that thread. */
  sendMessage(chatId: string, text: string, opts?: { threadId?: string }): Promise<Message>;
  /**
   * Sends a file with an optional caption. Returns the sent message, or
   * undefined when it only arrives later as a 'message' event.
   */
  sendFile?(chatId: string, file: OutgoingFile, opts?: { caption?: string; threadId?: string }): Promise<Message | undefined>;
  markRead(chatId: string): Promise<void>;
  /** Answers the current login prompt (phone, code or password). */
  submitLogin?(value: string): void;
  /** Downloads the media of a message (by global id), for the /api/media endpoint. */
  downloadMedia?(messageId: string, attachment?: Attachment): Promise<MediaFile | undefined>;
  /** Abandons the current login and starts over from the first step (e.g. wrong phone). */
  restartLogin?(): void;
  /** A thread's first message and all its replies (global id of the first message). */
  getReplies?(messageId: string): Promise<Message[]>;
  /** Profile picture of a person or chat, by network id. */
  getAvatar?(id: string): Promise<MediaFile | undefined>;
  /** People that can be @mentioned, for autocomplete. */
  listPeople?(): Promise<Person[]>;
  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]): void;
}
