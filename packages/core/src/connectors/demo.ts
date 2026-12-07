import { EventEmitter } from 'node:events';
import type { Account, Chat, ChatType, Message } from '../model.js';
import { chatGlobalId, messageGlobalId } from '../model.js';
import type { Connector, ConnectorEvents } from './types.js';

// Fake network used to exercise the UI without real credentials.
// Enabled with ALLINONE_DEMO=1 (on by default in `npm run dev`).

const SEED: { native: string; title: string; type: ChatType; people: string[] }[] = [
  { native: 'guild', title: 'Guilda <Raid Night>', type: 'group', people: ['Thrall', 'Jaina', 'Anduin'] },
  { native: 'sylvanas', title: 'Sylvanas', type: 'dm', people: ['Sylvanas'] },
  { native: 'eng', title: '#engenharia', type: 'channel', people: ['Gazlowe', 'Mekkatorque'] },
  { native: 'chen', title: 'Chen Stormstout', type: 'dm', people: ['Chen'] },
];

const LINES = [
  'Bora raid hoje às 21h?',
  'Alguém viu o PR novo?',
  'Deploy feito ✅',
  'Lok\'tar ogar!',
  'Vou atrasar uns 10 min',
  'Manda o link da call',
  'Quem leva os flasks?',
  'Revisa quando puder 🙏',
];

let seq = 0;
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export class DemoConnector implements Connector {
  readonly account: Account;
  private emitter = new EventEmitter();
  private chats = new Map<string, Chat>();
  private messages = new Map<string, Message[]>();
  private timer?: NodeJS.Timeout;

  constructor(name: string, private intervalMs = 7000) {
    this.account = { id: `demo:${name}`, network: 'demo', label: `Demo (${name})`, status: 'disconnected' };
  }

  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]) {
    this.emitter.on(event, listener);
  }

  async connect() {
    const now = Date.now();
    for (const s of SEED) {
      const id = chatGlobalId(this.account.id, s.native);
      const chat: Chat = { id, accountId: this.account.id, network: 'demo', title: s.title, type: s.type, unread: 0, lastMessageAt: 0 };
      this.chats.set(id, chat);
      const history: Message[] = [];
      for (let i = 5; i >= 1; i--) history.unshift(this.make(chat, pick(s.people), pick(LINES), now - i * 60_000));
      this.messages.set(id, history);
      chat.lastMessageAt = history[0].ts;
    }
    this.setStatus('connected');
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  async disconnect() {
    clearInterval(this.timer);
    this.setStatus('disconnected');
  }

  async listChats() {
    return [...this.chats.values()];
  }

  async getMessages(chatId: string, opts: { before?: number; limit?: number } = {}) {
    const all = this.messages.get(chatId) ?? [];
    return all.filter((m) => opts.before === undefined || m.ts < opts.before).slice(0, opts.limit ?? 50);
  }

  async sendMessage(chatId: string, text: string) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error(`Unknown chat ${chatId}`);
    const msg = this.make(chat, 'Você', text, Date.now(), true);
    this.push(chat, msg);
    return msg;
  }

  async markRead(chatId: string) {
    const chat = this.chats.get(chatId);
    if (!chat) return;
    chat.unread = 0;
    this.emitter.emit('chat', { ...chat });
  }

  private tick() {
    const chat = pick([...this.chats.values()]);
    const seed = SEED.find((s) => chatGlobalId(this.account.id, s.native) === chat.id)!;
    chat.unread += 1;
    this.push(chat, this.make(chat, pick(seed.people), pick(LINES), Date.now()));
  }

  private push(chat: Chat, msg: Message) {
    this.messages.get(chat.id)!.unshift(msg);
    chat.lastMessageAt = msg.ts;
    this.emitter.emit('chat', { ...chat });
    this.emitter.emit('message', msg);
  }

  private make(chat: Chat, author: string, text: string, ts: number, outgoing = false): Message {
    return {
      id: messageGlobalId(chat.id, `${ts}-${++seq}`),
      chatId: chat.id,
      accountId: this.account.id,
      network: 'demo',
      author,
      text,
      attachments: [],
      ts,
      outgoing,
    };
  }

  private setStatus(status: Account['status']) {
    this.account.status = status;
    this.emitter.emit('status', { ...this.account });
  }
}
