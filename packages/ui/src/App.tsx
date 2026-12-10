import { useCallback, useEffect, useState } from 'react';
import { api, NETWORKS, type Account, type Chat, type Column as ColumnModel, type ServerEvent } from './api';
import { ChatList } from './ChatList';
import { Column } from './columns/Column';
import { useConnected, useLiveEvent } from './live';
import { Logo, NetworkIcon } from './icons';
import { LoginDialog } from './LoginDialog';
import { ThreadPanel } from './thread/ThreadPanel';

const STATUS: Record<Account['status'], string> = {
  connecting: 'conectando…',
  login: 'aguardando login (clique)',
  connected: 'conectado',
  disconnected: 'desconectado',
  error: 'erro',
};

const STATUS_DOT: Record<Account['status'], string> = {
  connecting: 'bg-amber-400 animate-pulse',
  login: 'bg-amber-400',
  connected: 'bg-emerald-500',
  disconnected: 'bg-zinc-500',
  error: 'bg-red-500',
};

const columnInitials = (title: string) =>
  title
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-ZÀ-Ú]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || title.slice(0, 2);

/** Presets offered by the "add column" menu. */
const PRESETS: { label: string; make: () => Omit<ColumnModel, 'id'> }[] = [
  { label: 'Recentes (todas as redes)', make: () => ({ kind: 'feed', title: 'Recentes', filter: {} }) },
  { label: 'Não lidas', make: () => ({ kind: 'unread', title: 'Não lidas', filter: {} }) },
  { label: 'Mensagens diretas', make: () => ({ kind: 'feed', title: 'Mensagens diretas', filter: { chatType: 'dm' } }) },
  { label: 'Grupos', make: () => ({ kind: 'feed', title: 'Grupos', filter: { chatType: 'group' } }) },
  { label: 'Canais', make: () => ({ kind: 'feed', title: 'Canais', filter: { chatType: 'channel' } }) },
  ...(['telegram', 'slack', 'whatsapp', 'demo'] as const).map((network) => ({
    label: `Só ${NETWORKS[network].label}`,
    make: () => ({ kind: 'feed' as const, title: NETWORKS[network].label, filter: { network } }),
  })),
];

export function App() {
  const [columns, setColumns] = useState<ColumnModel[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [openChat, setOpenChat] = useState<{ chatId: string; threadId?: string }>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [listOpen, setListOpen] = useState(() => localStorage.getItem('allinone.chatlist') !== 'closed');
  const [reloadKey, setReloadKey] = useState(0);
  const [loginFor, setLoginFor] = useState<string>();
  const [dismissedLogin, setDismissedLogin] = useState<string>();
  const connected = useConnected();

  useEffect(() => {
    api.columns().then(setColumns);
    api.accounts().then(setAccounts);
  }, []);

  const onEvent = useCallback((e: ServerEvent) => {
    if (e.type === 'synced') setReloadKey((k) => k + 1);
    if (e.type === 'chat-removed') {
      // A column pinned to a chat the user left has nothing left to show.
      setColumns((prev) => {
        const next = prev.filter((c) => c.filter.chatId !== e.chatId);
        if (next.length !== prev.length) api.saveColumns(next).catch(console.error);
        return next;
      });
    }
    if (e.type !== 'account') return;
    setAccounts((prev) => {
      const i = prev.findIndex((a) => a.id === e.account.id);
      return i < 0 ? [...prev, e.account] : prev.map((a, j) => (j === i ? e.account : a));
    });
  }, []);

  // Pop the login dialog for an account that asks for one, unless dismissed;
  // clicking its avatar in the sidebar reopens it.
  const loginAccount = accounts.find(
    (a) => a.status === 'login' && a.login && (a.id === loginFor || a.id !== dismissedLogin),
  );
  useLiveEvent(onEvent);

  const save = (next: ColumnModel[]) => {
    setColumns(next);
    api.saveColumns(next).catch(console.error);
  };

  const addColumn = (col: Omit<ColumnModel, 'id'>) => {
    save([...columns, { ...col, id: crypto.randomUUID() }]);
    setMenuOpen(false);
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    save(next);
  };

  const closeChat = useCallback(() => setOpenChat(undefined), []);

  const pin = (chat: Chat) => addColumn({ kind: 'chat', title: chat.title, filter: { chatId: chat.id } });

  return (
    <div className="flex h-full">
      <nav className="flex w-[68px] shrink-0 flex-col items-center border-r border-zinc-800/80 bg-zinc-900/80 py-3">
        <div className="mb-3" title="AllInOne">
          <Logo size={38} />
        </div>
        <button
          onClick={() =>
            setListOpen((v) => {
              localStorage.setItem('allinone.chatlist', v ? 'closed' : 'open');
              return !v;
            })
          }
          aria-label="Conversas"
          title={listOpen ? 'Esconder conversas' : 'Mostrar conversas'}
          className={`mb-2 flex size-10 items-center justify-center rounded-xl transition ${listOpen ? 'bg-zinc-700 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white'}`}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a8 8 0 01-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1121 12z" />
            <path d="M8.5 10.5h7M8.5 14h4.5" />
          </svg>
        </button>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Adicionar coluna"
          title="Adicionar coluna"
          className={`flex size-10 items-center justify-center rounded-xl transition ${menuOpen ? 'bg-sky-600 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white'}`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>

        {/* One shortcut per column: scrolls it into view. */}
        <div className="scroll-thin mt-3 flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto border-t border-zinc-800 pt-3">
          {columns.map((c) => (
            <button
              key={c.id}
              title={c.title}
              onClick={() => document.getElementById(`column-${c.id}`)?.scrollIntoView({ behavior: 'smooth', inline: 'start' })}
              className="flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            >
              {c.filter.network ? <NetworkIcon network={c.filter.network} size={18} /> : columnInitials(c.title)}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-col items-center gap-2.5 border-t border-zinc-800 pt-3">
          {accounts.map((a) => (
            <button
              key={a.id}
              onClick={() => a.status === 'login' && (setLoginFor(a.id), setDismissedLogin(undefined))}
              title={`${a.label}: ${STATUS[a.status]}${a.error ? ` (${a.error})` : ''}`}
              className={`relative flex size-10 items-center justify-center rounded-xl bg-zinc-800/70 ${a.status === 'login' ? 'cursor-pointer ring-2 ring-amber-400' : 'cursor-default'}`}
            >
              <span style={{ opacity: a.status === 'connected' ? 1 : 0.45 }}>
                <NetworkIcon network={a.network} size={22} />
              </span>
              <span className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-zinc-900 ${STATUS_DOT[a.status]}`} />
            </button>
          ))}
          <span
            title={connected ? 'Conectado ao core' : 'Sem conexão com o core'}
            className={`mt-1 flex items-center gap-1 text-[10px] ${connected ? 'text-zinc-500' : 'text-red-400'}`}
          >
            <span className={`size-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`} />
            {connected ? 'online' : 'offline'}
          </span>
        </div>
      </nav>

      {menuOpen && (
        <div className="absolute left-[76px] top-[104px] z-10 w-64 rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-xl">
          {PRESETS.map((p) => (
            <button key={p.label} onClick={() => addColumn(p.make())} className="block w-full px-3 py-2 text-left text-sm hover:bg-zinc-800">
              {p.label}
            </button>
          ))}
          <p className="border-t border-zinc-800 px-3 py-2 text-xs text-zinc-500">
            Dica: abra uma conversa e use “Fixar como coluna”.
          </p>
        </div>
      )}

      {listOpen && (
        <ChatList
          accounts={accounts}
          activeChatId={openChat?.chatId}
          reloadKey={reloadKey}
          onOpen={(chatId) => {
            setMenuOpen(false);
            setOpenChat({ chatId });
          }}
        />
      )}

      <main className="scroll-thin flex flex-1 overflow-x-auto">
        {columns.map((c, i) => (
          <Column
            key={c.id}
            column={c}
            reloadKey={reloadKey}
            onOpenChat={(chatId, threadId) => setOpenChat({ chatId, threadId })}
            onMove={(dir) => move(i, dir)}
            onRemove={() => save(columns.filter((x) => x.id !== c.id))}
          />
        ))}
        {columns.length === 0 && (
          <div className="m-auto text-center text-zinc-500">
            <p>Nenhuma coluna.</p>
            <button onClick={() => setMenuOpen(true)} className="mt-2 text-sky-400 hover:underline">
              Adicionar a primeira
            </button>
          </div>
        )}
      </main>

      {loginAccount && (
        <LoginDialog
          account={loginAccount}
          onClose={() => {
            setDismissedLogin(loginAccount.id);
            setLoginFor(undefined);
          }}
        />
      )}

      {openChat && (
        <ThreadPanel
          chatId={openChat.chatId}
          threadId={openChat.threadId}
          onThread={(threadId) => setOpenChat((o) => o && { ...o, threadId })}
          onClose={closeChat}
          onPin={pin}
        />
      )}
    </div>
  );
}
