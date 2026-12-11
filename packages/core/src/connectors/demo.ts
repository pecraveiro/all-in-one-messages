import { EventEmitter } from 'node:events';
import type { Account, Chat, ChatType, Message, Network } from '../model.js';
import { chatGlobalId, messageGlobalId } from '../model.js';
import type { Connector, ConnectorEvents } from './types.js';

// Fake accounts used to try the UI without real credentials (ALLINONE_DEMO=1,
// on by default when no network is configured). The story: a small coffee
// roastery whose owner gets customers and family on WhatsApp, the team on
// Slack, and suppliers and local shop owners on Telegram.

export type DemoLang = 'en' | 'pt';

type L10n = Record<DemoLang, string>;
/** null author = sent by the user. */
type Line = [author: string | null, text: L10n];

interface DemoChat {
  native: string;
  title: L10n;
  type: ChatType;
  /** Unread messages when the demo starts. */
  unread: number;
  /** How long ago the last message of the history was sent. */
  minutesAgo: number;
  history: Line[];
  /** Lines that keep arriving while the demo runs. */
  live?: Line[];
}

const t = (en: string, pt: string): L10n => ({ en, pt });

const SCENARIOS: Record<Exclude<Network, 'demo'>, { label: L10n; chats: DemoChat[] }> = {
  whatsapp: {
    label: t('Aurora Coffee · WhatsApp Business', 'Café Aurora · WhatsApp Business'),
    chats: [
      {
        native: 'mariana',
        title: t('Mariana Costa', 'Mariana Costa'),
        type: 'dm',
        unread: 2,
        minutesAgo: 1,
        history: [
          ['Mariana Costa', t('Hi! I ordered the Espresso Blend on Monday 😊', 'Oi! Comprei o Blend Espresso na segunda 😊')],
          [null, t('Hi Mariana! Thanks for your order, let me check it for you.', 'Oi, Mariana! Obrigado pela compra, já vou verificar.')],
          ['Mariana Costa', t('It’s order #4821. Has it shipped yet?', 'É o pedido #4821. Já foi enviado?')],
          ['Mariana Costa', t('I need it before Saturday, it’s a gift 🎁', 'Preciso antes de sábado, é presente 🎁')],
        ],
        live: [
          ['Mariana Costa', t('Just got the tracking code, thank you! 🙌', 'Recebi o código de rastreio, obrigada! 🙌')],
          ['Mariana Costa', t('Can I add a moka pot to the same order?', 'Dá pra incluir uma cafeteira italiana no mesmo pedido?')],
        ],
      },
      {
        native: 'bakery',
        title: t('Golden Crust Bakery', 'Padaria Pão Dourado'),
        type: 'dm',
        unread: 1,
        minutesAgo: 6,
        history: [
          ['Antônio', t('Good morning! Can we get 20 kg of the house blend this week?', 'Bom dia! Consegue 20 kg do blend da casa essa semana?')],
          [null, t('Morning, Antônio! Sure. Does Thursday delivery work?', 'Bom dia, seu Antônio! Consigo sim, entrega na quinta serve?')],
          ['Antônio', t('Perfect. Please send the invoice to the usual email 📄', 'Perfeito. Manda a nota fiscal no e-mail de sempre 📄')],
        ],
        live: [['Antônio', t('Could you add 5 kg of decaf too?', 'Dá pra incluir 5 kg de descafeinado também?')]],
      },
      {
        native: 'family',
        title: t('Family 🏡', 'Família 🏡'),
        type: 'group',
        unread: 3,
        minutesAgo: 12,
        history: [
          ['Mom', t('Sunday lunch here, is everyone coming?', 'Almoço de domingo aqui, todo mundo vem?')],
          [null, t('Count me in. I’ll bring the coffee, obviously ☕', 'Tô dentro. Levo o café, claro ☕')],
          ['Bia', t('I’m in! Bringing dessert 🍰', 'Eu vou! Levo a sobremesa 🍰')],
          ['Uncle Carlos', t('Save me a seat 😄', 'Guarda um lugar pra mim 😄')],
        ],
        live: [['Mom', t('Lunch at 1 pm, don’t be late!', 'Almoço à 1 da tarde, não se atrasem!')]],
      },
      {
        native: 'pedro',
        title: t('Pedro Alves', 'Pedro Alves'),
        type: 'dm',
        unread: 0,
        minutesAgo: 40,
        history: [
          ['Pedro Alves', t('Do you ship to Curitiba?', 'Vocês entregam em Curitiba?')],
          [null, t('We do! Free shipping on orders over R$150 🚚', 'Entregamos! Frete grátis acima de R$150 🚚')],
          ['Pedro Alves', t('Great, ordering now', 'Ótimo, vou fazer o pedido agora')],
        ],
      },
    ],
  },
  slack: {
    label: t('Aurora Coffee (Slack)', 'Café Aurora (Slack)'),
    chats: [
      {
        native: 'sales',
        title: t('#sales', '#vendas'),
        type: 'channel',
        unread: 2,
        minutesAgo: 3,
        history: [
          ['Júlia Santos', t('Closed the deal with Hotel Atlântico 🎉 50 kg/month starting in May', 'Fechamos com o Hotel Atlântico 🎉 50 kg/mês a partir de maio')],
          ['Rafael Lima', t('Huge! I’ll plan the extra roast batches', 'Que notícia! Já vou planejar as torras extras')],
          [null, t('Amazing work, Júlia 👏', 'Trabalho incrível, Júlia 👏')],
          ['Júlia Santos', t('Sending the contract for signature today', 'Envio o contrato pra assinatura hoje')],
        ],
        live: [['Júlia Santos', t('New wholesale lead: Central Café wants samples ☕', 'Novo lead de atacado: o Café Central quer amostras ☕')]],
      },
      {
        native: 'logistics',
        title: t('#logistics', '#logistica'),
        type: 'channel',
        unread: 1,
        minutesAgo: 8,
        history: [
          ['Camila Rocha', t('38 online orders packed for today 📦', '38 pedidos do site embalados pra hoje 📦')],
          ['Rafael Lima', t('Courier pickup confirmed for 2 pm', 'Coleta da transportadora confirmada às 14h')],
          ['Camila Rocha', t('Order #4821 (Mariana) is in this batch', 'O pedido #4821 (Mariana) está nesse lote')],
        ],
        live: [['Camila Rocha', t('Pickup done ✅ tracking codes sent to customers', 'Coleta feita ✅ códigos de rastreio enviados aos clientes')]],
      },
      {
        native: 'rafael',
        title: t('Rafael Lima', 'Rafael Lima'),
        type: 'dm',
        unread: 0,
        minutesAgo: 25,
        history: [
          ['Rafael Lima', t('Roaster #2 is back after maintenance 🔧', 'O torrador 2 voltou da manutenção 🔧')],
          [null, t('Great, thanks for handling it so fast', 'Ótimo, obrigado por resolver tão rápido')],
          ['Rafael Lima', t('Next service is due in 3 months', 'Próxima revisão em 3 meses')],
        ],
      },
      {
        native: 'general',
        title: t('#general', '#geral'),
        type: 'channel',
        unread: 0,
        minutesAgo: 55,
        history: [
          ['Lucas Pereira', t('Please welcome Ana, our new barista trainer! 👋', 'Boas-vindas à Ana, nossa nova instrutora de baristas! 👋')],
          ['Camila Rocha', t('Welcome, Ana! 🎉', 'Bem-vinda, Ana! 🎉')],
          ['Júlia Santos', t('Team coffee tasting on Friday at 4 pm ☕', 'Degustação com o time sexta às 16h ☕')],
        ],
      },
    ],
  },
  telegram: {
    label: t('Aurora Coffee (Telegram)', 'Café Aurora (Telegram)'),
    chats: [
      {
        native: 'supplier',
        title: t('João · Green coffee supplier', 'João · Fornecedor de café'),
        type: 'dm',
        unread: 1,
        minutesAgo: 5,
        history: [
          ['João Mendes', t('The new harvest from Sul de Minas just arrived', 'Chegou a safra nova do Sul de Minas')],
          [null, t('Great! Can you hold 12 bags of the yellow bourbon?', 'Ótimo! Consegue separar 12 sacas do bourbon amarelo?')],
          ['João Mendes', t('Reserved ✅ Delivery on Tuesday', 'Reservado ✅ Entrego na terça')],
        ],
        live: [['João Mendes', t('Sending you the lot analysis report 📊', 'Te mando o laudo do lote 📊')]],
      },
      {
        native: 'merchants',
        title: t('Downtown Merchants', 'Lojistas do Centro'),
        type: 'group',
        unread: 4,
        minutesAgo: 15,
        history: [
          ['Fernanda', t('Street fair this Saturday, who’s joining?', 'Feirinha de rua neste sábado, quem participa?')],
          ['Marcos', t('The bookstore is in 📚', 'A livraria tá dentro 📚')],
          [null, t('We’ll have a coffee stand ☕', 'A gente vai ter uma barraca de café ☕')],
          ['Paula', t('Love it! How about a book + coffee combo?', 'Amei! Bora fazer um combo livro + café?')],
        ],
        live: [['Fernanda', t('Setup starts at 8 am, see you there!', 'A montagem começa às 8h, até lá!')]],
      },
      {
        native: 'news',
        title: t('Specialty Coffee News', 'Café Especial News'),
        type: 'channel',
        unread: 0,
        minutesAgo: 90,
        history: [
          ['Specialty Coffee News', t('Green coffee prices up 4% this week 📈', 'Preço do café verde sobe 4% na semana 📈')],
          ['Specialty Coffee News', t('Cupping championship registrations are open', 'Abertas as inscrições para o campeonato de cupping')],
        ],
      },
    ],
  },
};

/** Names shown in Portuguese. */
const PT_NAMES: Record<string, string> = { Mom: 'Mãe', 'Uncle Carlos': 'Tio Carlos', 'Specialty Coffee News': 'Café Especial News' };

let seq = 0;
const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export interface DemoOptions {
  /** Which network the fake account looks like. 'demo' mixes every scenario. */
  network?: Network;
  lang?: DemoLang;
}

export class DemoConnector implements Connector {
  readonly account: Account;
  private emitter = new EventEmitter();
  private chats = new Map<string, Chat>();
  private messages = new Map<string, Message[]>();
  private seeds = new Map<string, DemoChat>();
  private timer?: NodeJS.Timeout;
  private network: Network;
  private lang: DemoLang;

  constructor(name: string, private intervalMs = 7000, opts: DemoOptions = {}) {
    this.network = opts.network ?? 'demo';
    this.lang = opts.lang ?? 'en';
    const label = this.network === 'demo' ? `Demo (${name})` : `${SCENARIOS[this.network].label[this.lang]} · demo`;
    const id = this.network === 'demo' ? `demo:${name}` : `demo-${this.network}:${name}`;
    this.account = { id, network: this.network, label, status: 'disconnected' };
  }

  on<E extends keyof ConnectorEvents>(event: E, listener: ConnectorEvents[E]) {
    this.emitter.on(event, listener);
  }

  private scenario(): DemoChat[] {
    return this.network === 'demo' ? Object.values(SCENARIOS).flatMap((s) => s.chats) : SCENARIOS[this.network].chats;
  }

  private name(author: string) {
    return this.lang === 'pt' ? (PT_NAMES[author] ?? author) : author;
  }

  async connect() {
    const now = Date.now();
    for (const s of this.scenario()) {
      const id = chatGlobalId(this.account.id, s.native);
      const chat: Chat = {
        id,
        accountId: this.account.id,
        network: this.network,
        title: s.title[this.lang],
        type: s.type,
        unread: s.unread,
        lastMessageAt: 0,
      };
      this.chats.set(id, chat);
      this.seeds.set(id, s);
      // Oldest first in the script, two minutes apart; stored newest first.
      const n = s.history.length;
      const history = s.history
        .map(([author, text], i) => this.make(chat, author, text[this.lang], now - s.minutesAgo * 60_000 - (n - 1 - i) * 2 * 60_000))
        .reverse();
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
    const msg = this.make(chat, null, text, Date.now());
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
    const live = [...this.chats.values()].filter((c) => this.seeds.get(c.id)?.live?.length);
    if (!live.length) return;
    const chat = pick(live);
    const [author, text] = pick(this.seeds.get(chat.id)!.live!);
    chat.unread += 1;
    this.push(chat, this.make(chat, author, text[this.lang], Date.now()));
  }

  private push(chat: Chat, msg: Message) {
    this.messages.get(chat.id)!.unshift(msg);
    chat.lastMessageAt = msg.ts;
    this.emitter.emit('chat', { ...chat });
    this.emitter.emit('message', msg);
  }

  private make(chat: Chat, author: string | null, text: string, ts: number): Message {
    return {
      id: messageGlobalId(chat.id, `${ts}-${++seq}`),
      chatId: chat.id,
      accountId: this.account.id,
      network: this.network,
      author: author === null ? (this.lang === 'pt' ? 'Você' : 'You') : this.name(author),
      text,
      attachments: [],
      ts,
      outgoing: author === null,
    };
  }

  private setStatus(status: Account['status']) {
    this.account.status = status;
    this.emitter.emit('status', { ...this.account });
  }
}
