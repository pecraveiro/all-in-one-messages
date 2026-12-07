import { useCallback, useEffect, useState } from 'react';
import { api, NETWORKS, type Account, type Chat, type Column as ColumnModel, type ServerEvent } from './api';
import { Column } from './columns/Column';
import { useConnected, useLiveEvent } from './live';
import { LoginDialog } from './LoginDialog';
import { ThreadPanel } from './thread/ThreadPanel';

const STATUS: Record<Account['status'], string> = {
  connecting: 'conectando…',
  login: 'aguardando login (clique)',
  connected: 'conectado',
  disconnected: 'desconectado',
  error: 'erro',
};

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
  const [openChat, setOpenChat] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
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

  const pin = (chat: Chat) => addColumn({ kind: 'chat', title: chat.title, filter: { chatId: chat.id } });

  return (
    <div className="flex h-full">
      <nav className="flex w-16 shrink-0 flex-col items-center gap-3 border-r border-zinc-800 bg-zinc-900 py-4">
        <div className="text-lg font-black tracking-tight" title="AllInOne">
          A<span className="text-sky-400">1</span>
        </div>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="Adicionar coluna"
          title="Adicionar coluna"
          className="flex size-10 items-center justify-center rounded-lg bg-zinc-800 text-xl hover:bg-sky-600"
        >
          +
        </button>
        <div className="mt-auto flex flex-col items-center gap-2">
          {accounts.map((a) => (
            <button
              key={a.id}
              onClick={() => a.status === 'login' && (setLoginFor(a.id), setDismissedLogin(undefined))}
              title={`${a.label}: ${STATUS[a.status]}${a.error ? ` (${a.error})` : ''}`}
              className={`relative flex size-8 items-center justify-center rounded-full text-xs font-bold text-zinc-950 ${a.status === 'login' ? 'cursor-pointer ring-2 ring-amber-400' : 'cursor-default'}`}
              style={{ background: NETWORKS[a.network].color, opacity: a.status === 'connected' ? 1 : 0.5 }}
            >
              {NETWORKS[a.network].label[0]}
              {a.status === 'error' && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-red-500" />}
            </button>
          ))}
          <span
            title={connected ? 'Conectado ao core' : 'Sem conexão com o core'}
            className={`size-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`}
          />
        </div>
      </nav>

      {menuOpen && (
        <div className="absolute left-16 top-14 z-10 w-64 rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-xl">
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

      <main className="scroll-thin flex flex-1 overflow-x-auto">
        {columns.map((c, i) => (
          <Column
            key={c.id}
            column={c}
            reloadKey={reloadKey}
            onOpenChat={setOpenChat}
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

      {openChat && <ThreadPanel chatId={openChat} onClose={() => setOpenChat(undefined)} onPin={pin} />}
    </div>
  );
}
