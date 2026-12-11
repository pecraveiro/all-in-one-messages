import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * Tiny i18n: English is the default, Brazilian Portuguese the alternative.
 * The choice is saved in localStorage; with none saved, a Portuguese browser gets PT-BR.
 */
export type Lang = 'en' | 'pt';

export const LANGS: { id: Lang; label: string; short: string }[] = [
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'pt', label: 'Português (Brasil)', short: 'PT' },
];

const en = {
  locale: 'en-US',

  // Accounts / sidebar
  status: {
    connecting: 'connecting…',
    login: 'waiting for login (click)',
    connected: 'connected',
    disconnected: 'disconnected',
    error: 'error',
  },
  chats: 'Chats',
  showChats: 'Show chats',
  hideChats: 'Hide chats',
  addColumn: 'Add column',
  coreOnline: 'Connected to the core',
  coreOffline: 'No connection to the core',
  online: 'online',
  offline: 'offline',
  language: 'Language',

  // Columns
  recent: 'Recent',
  recentAll: 'Recent (all networks)',
  unread: 'Unread',
  dms: 'Direct messages',
  groups: 'Groups',
  channels: 'Channels',
  only: (network: string) => `Only ${network}`,
  pinTip: 'Tip: open a chat and use “Pin as column”.',
  noColumns: 'No columns yet.',
  addFirst: 'Add your first one',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  removeColumn: 'Remove column',
  noMessages: 'No messages yet.',
  loadMore: 'Load more',
  allCaughtUp: 'All caught up ✨',

  // Messages
  now: 'now',
  minutes: (n: number) => `${n} min`,
  replies: (n: number) => `${n} ${n === 1 ? 'reply' : 'replies'}`,
  threadReply: '↳ reply in thread',
  edited: 'edited',
  you: 'You',
  attachmentPreview: '📎 Attachment',
  attachment: {
    image: 'Image',
    video: 'Video',
    audio: 'Audio',
    file: 'File',
    sticker: 'Sticker',
    other: 'Attachment',
  },
  openFullSize: 'Open full size',
  download: 'Download',

  // Chat list
  searchChats: 'Search chats',
  all: 'All',
  noChatsFound: 'No chats found.',
  allRead: 'All caught up 🎉',
  noChatsYet: 'No chats yet.',

  // Thread panel
  backToChat: 'Back to the chat',
  thread: 'Thread',
  pinAsColumn: 'Pin as column',
  pin: 'Pin',
  close: 'Close',
  noRepliesYet: 'No replies yet',

  // Composer
  fileTooBig: (names: string) => `File too large (max. 100 MB): ${names}`,
  file: 'file',
  pastedPrefix: 'pasted',
  removeFile: (name: string) => `Remove ${name}`,
  attachFile: 'Attach file',
  send: 'Send',
  captionPlaceholder: 'Caption (optional)…',
  replyPlaceholder: 'Reply…',
  replyThreadPlaceholder: 'Reply in thread…',
  keyboardHint: 'Enter sends, Shift+Enter adds a line, @ mentions',
  sendingFiles: (n: number) => (n > 1 ? `Sending ${n} files…` : 'Sending file…'),

  // Login
  connectTo: (network: string) => `Connect ${network}`,
  phoneTitle: 'Your phone number',
  phoneHelp: 'With country code, e.g. +15551234567',
  phonePlaceholder: '+1 555 123 4567',
  codeTitle: 'Login code',
  codeHelp: 'Telegram sent a code to your app (or by SMS).',
  passwordTitle: 'Two-step verification password',
  passwordHelp: 'Your account’s 2FA password.',
  passwordPlaceholder: 'Password',
  sentTo: 'Sent to',
  editNumber: 'Edit number',
  hint: 'Hint:',
  sending: 'Sending…',
  continue: 'Continue',
  later: 'Later',
  pairingTitle: 'Type this code on your phone',
  pairingStep1: (phone: ReactNode) => (
    <>
      In WhatsApp on your phone ({phone}), open <b>Settings → Linked devices</b>.
    </>
  ),
  pairingStep2: (
    <>
      Tap <b>Link a device</b>, then <b>Link with phone number instead</b>.
    </>
  ),
  pairingStep3: 'Type the code above.',
  backToQr: 'Back to the QR code',
  scanTitle: 'Scan with WhatsApp',
  scanStep1: (
    <>
      On your phone, open <b>WhatsApp → Settings → Linked devices</b>.
    </>
  ),
  scanStep2: (
    <>
      Tap <b>Link a device</b> and point the camera at the code.
    </>
  ),
  qrAlt: 'QR code to link WhatsApp',
  generatingCode: 'Generating code…',
  qrRefresh: 'The code refreshes by itself every ~20 seconds.',
  yourNumber: 'Your number, with country and area code',
  generating: 'Generating…',
  generate: 'Get code',
  linkWithPhone: 'Link with phone number',
  whatsappDisclaimer:
    'AllInOne joins as a linked device, just like WhatsApp Web. The connection is not official; the session stays on this computer only. You can disconnect it any time under Linked devices.',
};

type Dict = typeof en;

const pt: Dict = {
  locale: 'pt-BR',

  status: {
    connecting: 'conectando…',
    login: 'aguardando login (clique)',
    connected: 'conectado',
    disconnected: 'desconectado',
    error: 'erro',
  },
  chats: 'Conversas',
  showChats: 'Mostrar conversas',
  hideChats: 'Esconder conversas',
  addColumn: 'Adicionar coluna',
  coreOnline: 'Conectado ao core',
  coreOffline: 'Sem conexão com o core',
  online: 'online',
  offline: 'offline',
  language: 'Idioma',

  recent: 'Recentes',
  recentAll: 'Recentes (todas as redes)',
  unread: 'Não lidas',
  dms: 'Mensagens diretas',
  groups: 'Grupos',
  channels: 'Canais',
  only: (network) => `Só ${network}`,
  pinTip: 'Dica: abra uma conversa e use “Fixar como coluna”.',
  noColumns: 'Nenhuma coluna.',
  addFirst: 'Adicionar a primeira',
  moveLeft: 'Mover para a esquerda',
  moveRight: 'Mover para a direita',
  removeColumn: 'Remover coluna',
  noMessages: 'Nenhuma mensagem ainda.',
  loadMore: 'Carregar mais',
  allCaughtUp: 'Tudo lido ✨',

  now: 'agora',
  minutes: (n) => `${n} min`,
  replies: (n) => `${n} ${n === 1 ? 'resposta' : 'respostas'}`,
  threadReply: '↳ resposta em thread',
  edited: 'editada',
  you: 'Você',
  attachmentPreview: '📎 Anexo',
  attachment: {
    image: 'Imagem',
    video: 'Vídeo',
    audio: 'Áudio',
    file: 'Arquivo',
    sticker: 'Figurinha',
    other: 'Anexo',
  },
  openFullSize: 'Abrir em tamanho real',
  download: 'Baixar',

  searchChats: 'Buscar conversa',
  all: 'Todas',
  noChatsFound: 'Nenhuma conversa encontrada.',
  allRead: 'Tudo lido 🎉',
  noChatsYet: 'Nenhuma conversa ainda.',

  backToChat: 'Voltar para a conversa',
  thread: 'Thread',
  pinAsColumn: 'Fixar como coluna',
  pin: 'Fixar',
  close: 'Fechar',
  noRepliesYet: 'Nenhuma resposta ainda',

  fileTooBig: (names) => `Arquivo grande demais (máx. 100 MB): ${names}`,
  file: 'arquivo',
  pastedPrefix: 'colado',
  removeFile: (name) => `Remover ${name}`,
  attachFile: 'Anexar arquivo',
  send: 'Enviar',
  captionPlaceholder: 'Legenda (opcional)…',
  replyPlaceholder: 'Responder…',
  replyThreadPlaceholder: 'Responder na thread…',
  keyboardHint: 'Enter envia, Shift+Enter quebra linha, @ menciona',
  sendingFiles: (n) => (n > 1 ? `Enviando ${n} arquivos…` : 'Enviando arquivo…'),

  connectTo: (network) => `Conectar ${network}`,
  phoneTitle: 'Seu número de telefone',
  phoneHelp: 'Com código do país, ex.: +5511999999999',
  phonePlaceholder: '+55 11 99999-9999',
  codeTitle: 'Código de login',
  codeHelp: 'O Telegram enviou um código para o seu app (ou por SMS).',
  passwordTitle: 'Senha de verificação em duas etapas',
  passwordHelp: 'A senha 2FA da sua conta.',
  passwordPlaceholder: 'Senha',
  sentTo: 'Enviado para',
  editNumber: 'Editar número',
  hint: 'Dica:',
  sending: 'Enviando…',
  continue: 'Continuar',
  later: 'Depois',
  pairingTitle: 'Digite este código no celular',
  pairingStep1: (phone) => (
    <>
      No WhatsApp do celular ({phone}), abra <b>Configurações → Aparelhos conectados</b>.
    </>
  ),
  pairingStep2: (
    <>
      Toque em <b>Conectar aparelho</b> e depois em <b>Conectar com número de telefone</b>.
    </>
  ),
  pairingStep3: 'Digite o código acima.',
  backToQr: 'Voltar para o QR code',
  scanTitle: 'Escaneie com o WhatsApp',
  scanStep1: (
    <>
      No celular, abra <b>WhatsApp → Configurações → Aparelhos conectados</b>.
    </>
  ),
  scanStep2: (
    <>
      Toque em <b>Conectar aparelho</b> e aponte a câmera para o código.
    </>
  ),
  qrAlt: 'QR code para conectar o WhatsApp',
  generatingCode: 'Gerando código…',
  qrRefresh: 'O código se renova sozinho a cada ~20 segundos.',
  yourNumber: 'Seu número, com DDI e DDD',
  generating: 'Gerando…',
  generate: 'Gerar código',
  linkWithPhone: 'Conectar com número de telefone',
  whatsappDisclaimer:
    'O AllInOne entra como um aparelho conectado, igual ao WhatsApp Web. A conexão não é oficial do WhatsApp; a sessão fica só neste computador. Você pode desconectar a qualquer momento em Aparelhos conectados.',
};

const DICTS: Record<Lang, Dict> = { en, pt };
const STORAGE_KEY = 'allinone.lang';

function initialLang(): Lang {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === 'en' || saved === 'pt') return saved;
  return navigator.language?.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}

let current: Lang = initialLang();
const listeners = new Set<() => void>();
document.documentElement.lang = current === 'pt' ? 'pt-BR' : 'en';

export function setLang(lang: Lang) {
  if (lang === current) return;
  current = lang;
  localStorage.setItem(STORAGE_KEY, lang);
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
  listeners.forEach((l) => l());
}

/** The active dictionary, for helpers outside components (dates, labels). */
export const tr = () => DICTS[current];

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Re-renders the component when the language changes. */
export function useI18n() {
  const lang = useSyncExternalStore(subscribe, () => current);
  return { t: DICTS[lang], lang, setLang };
}
