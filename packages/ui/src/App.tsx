import { useCallback, useEffect, useState } from 'react';
import { api, NETWORKS, type Account, type Chat, type Column as ColumnModel, type ServerEvent } from './api';
import { ChatList } from './ChatList';
import { Column, columnTitle } from './columns/Column';
import { useConnected, useLiveEvent } from './live';
import { Logo, NetworkIcon } from './icons';
import { LoginDialog } from './LoginDialog';
import { LANGS, useI18n } from './i18n';
import { isMobile } from './media';
import { ThreadPanel } from './thread/ThreadPanel';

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

/** Presets offered by the "add column" menu. Titles are derived from the filter (see columnTitle). */
const presets = (t: ReturnType<typeof useI18n>['t']): { label: string; make: () => Omit<ColumnModel, 'id'> }[] => [
  { label: t.recentAll, make: () => ({ kind: 'feed', title: t.recent, filter: {} }) },
  { label: t.unread, make: () => ({ kind: 'unread', title: t.unread, filter: {} }) },
  { label: t.dms, make: () => ({ kind: 'feed', title: t.dms, filter: { chatType: 'dm' } }) },
  { label: t.groups, make: () => ({ kind: 'feed', title: t.groups, filter: { chatType: 'group' } }) },
  { label: t.channels, make: () => ({ kind: 'feed', title: t.channels, filter: { chatType: 'channel' } }) },
  ...(['whatsapp', 'slack', 'telegram'] as const).map((network) => ({
    label: t.only(NETWORKS[network].label),
    make: () => ({ kind: 'feed' as const, title: NETWORKS[network].label, filter: { network } }),
  })),
];

const scrollToColumn = (id: string) =>
  requestAnimationFrame(() =>
    document.getElementById(`column-${id}`)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' }),
  );

export function App() {
  const [columns, setColumns] = useState<ColumnModel[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [openChat, setOpenChat] = useState<{ chatId: string; threadId?: string }>();
  const [menuOpen, setMenuOpen] = useState(false);
  // Phones start on the columns; the chat list covers the whole screen there.
  const [listOpen, setListOpen] = useState(() => !isMobile() && localStorage.getItem('allinone.chatlist') !== 'closed');
  const [reloadKey, setReloadKey] = useState(0);
  const [loginFor, setLoginFor] = useState<string>();
  const [dismissedLogin, setDismissedLogin] = useState<string>();
  const connected = useConnected();
  const { t, lang, setLang } = useI18n();
  const nextLang = LANGS[(LANGS.findIndex((l) => l.id === lang) + 1) % LANGS.length];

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
    const id = crypto.randomUUID();
    save([...columns, { ...col, id }]);
    setMenuOpen(false);
    if (isMobile()) setListOpen(false);
    scrollToColumn(id);
  };

  const toggleList = () =>
    setListOpen((v) => {
      if (!isMobile()) localStorage.setItem('allinone.chatlist', v ? 'closed' : 'open');
      return !v;
    });

  const goToColumn = (id: string) => {
    setMenuOpen(false);
    if (isMobile()) setListOpen(false);
    scrollToColumn(id);
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    save(next);
  };

  const closeChat = useCallback(() => setOpenChat(undefined), []);

  const pin = (chat: Chat) => {
    addColumn({ kind: 'chat', title: chat.title, filter: { chatId: chat.id } });
    // On a phone the panel covers everything: close it to show the new column.
    if (isMobile()) setOpenChat(undefined);
  };

  const navButton = (active: boolean, accent = 'bg-zinc-700') =>
    `flex size-10 shrink-0 items-center justify-center rounded-xl transition ${active ? `${accent} text-white` : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white'}`;

  return (
    <div className="flex h-full flex-col-reverse md:flex-row">
      {/* Bottom bar on phones, left rail from tablets up. */}
      <nav className="z-20 flex shrink-0 items-center gap-1.5 border-t border-zinc-800/80 bg-zinc-900 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:w-[68px] md:flex-col md:gap-0 md:border-r md:border-t-0 md:bg-zinc-900/80 md:px-0 md:py-3">
        <div className="mb-3 hidden md:block" title="AllInOne">
          <Logo size={38} />
        </div>
        <button onClick={toggleList} aria-label={t.chats} aria-pressed={listOpen} title={listOpen ? t.hideChats : t.showChats} className={`md:mb-2 ${navButton(listOpen)}`}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a8 8 0 01-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1121 12z" />
            <path d="M8.5 10.5h7M8.5 14h4.5" />
          </svg>
        </button>
        <button onClick={() => setMenuOpen((v) => !v)} aria-label={t.addColumn} aria-expanded={menuOpen} title={t.addColumn} className={navButton(menuOpen, 'bg-sky-600')}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>

        {/* One shortcut per column: scrolls it into view. */}
        <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto border-l border-zinc-800 pl-1.5 md:mt-3 md:w-full md:flex-col md:overflow-x-hidden md:overflow-y-auto md:border-l-0 md:border-t md:pl-0 md:pt-3">
          {columns.map((c) => {
            const title = columnTitle(c);
            return (
              <button
                key={c.id}
                title={title}
                aria-label={title}
                onClick={() => goToColumn(c.id)}
                className="flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                {c.filter.network ? <NetworkIcon network={c.filter.network} size={18} /> : columnInitials(title)}
              </button>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5 border-l border-zinc-800 pl-1.5 md:mt-3 md:flex-col md:gap-2.5 md:border-l-0 md:border-t md:pl-0 md:pt-3">
          {accounts.map((a) => (
            <button
              key={a.id}
              onClick={() => a.status === 'login' && (setLoginFor(a.id), setDismissedLogin(undefined))}
              title={`${a.label}: ${t.status[a.status]}${a.error ? ` (${a.error})` : ''}`}
              aria-label={`${a.label}: ${t.status[a.status]}`}
              className={`relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-zinc-800/70 md:size-10 ${a.status === 'login' ? 'cursor-pointer ring-2 ring-amber-400' : 'cursor-default'}`}
            >
              <span style={{ opacity: a.status === 'connected' ? 1 : 0.45 }}>
                <NetworkIcon network={a.network} size={22} />
              </span>
              <span className={`absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-zinc-900 ${STATUS_DOT[a.status]}`} />
            </button>
          ))}
          <button
            onClick={() => setLang(nextLang.id)}
            title={`${t.language}: ${LANGS.find((l) => l.id === lang)!.label} → ${nextLang.label}`}
            aria-label={`${t.language}: ${nextLang.label}`}
            className="flex h-7 shrink-0 items-center justify-center rounded-md px-1.5 text-[11px] font-semibold tracking-wide text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 md:mt-1"
          >
            {LANGS.find((l) => l.id === lang)!.short}
          </button>
          <span
            title={connected ? t.coreOnline : t.coreOffline}
            className={`flex items-center gap-1 text-[10px] ${connected ? 'text-zinc-500' : 'text-red-400'}`}
          >
            <span className={`size-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`} />
            <span className="hidden md:inline">{connected ? t.online : t.offline}</span>
          </span>
        </div>
      </nav>

      {menuOpen && (
        <>
          <div className="fixed inset-0 z-30 bg-black/40 md:bg-transparent" onClick={() => setMenuOpen(false)} />
          <div className="fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 rounded-xl border border-zinc-700 bg-zinc-900 py-1 shadow-xl md:absolute md:inset-x-auto md:bottom-auto md:left-[76px] md:top-[104px] md:w-64 md:rounded-lg">
            {presets(t).map((p) => (
              <button key={p.label} onClick={() => addColumn(p.make())} className="block w-full px-4 py-3 text-left text-sm hover:bg-zinc-800 md:px-3 md:py-2">
                {p.label}
              </button>
            ))}
            <p className="border-t border-zinc-800 px-4 py-2 text-xs text-zinc-500 md:px-3">{t.pinTip}</p>
          </div>
        </>
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1">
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

        {/* Phones: one full-width column at a time, swiped sideways. */}
        <main className="scroll-thin flex min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto md:snap-none">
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
            <div className="m-auto px-6 text-center text-zinc-500">
              <p>{t.noColumns}</p>
              <button onClick={() => setMenuOpen(true)} className="mt-2 text-sky-400 hover:underline">
                {t.addFirst}
              </button>
            </div>
          )}
        </main>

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

      {loginAccount && (
        <LoginDialog
          account={loginAccount}
          onClose={() => {
            setDismissedLogin(loginAccount.id);
            setLoginFor(undefined);
          }}
        />
      )}
    </div>
  );
}
