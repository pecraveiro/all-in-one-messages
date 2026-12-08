import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Person } from '../api';

/** People per account, fetched once per page load. */
const peopleCache = new Map<string, Promise<Person[]>>();
const peopleOf = (accountId: string) => {
  let p = peopleCache.get(accountId);
  if (!p) {
    p = api.people(accountId).catch(() => []);
    peopleCache.set(accountId, p);
  }
  return p;
};

/** What to insert after "@": the name Slack shows, unless it has spaces. */
const tagOf = (p: Person) => (/^\S+$/.test(p.name) ? p.name : p.handle);

/** The "@query" being typed right before the caret, if any. */
function mentionAt(text: string, caret: number) {
  const m = /(^|[\s(])@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2].toLowerCase() } : undefined;
}

export function Composer({ chatId, threadId, autoFocus }: { chatId: string; threadId?: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [people, setPeople] = useState<Person[]>([]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number>();
  const input = useRef<HTMLTextAreaElement>(null);

  const accountId = chatId.split('/')[0];
  useEffect(() => {
    let alive = true;
    peopleOf(accountId).then((p) => alive && setPeople(p));
    return () => {
      alive = false;
    };
  }, [accountId]);

  const mention = mentionAt(text, caret);
  const suggestions = useMemo(() => {
    if (!mention || mention.start === dismissed || !people.length) return [];
    const q = mention.query;
    const starts = (s: string) => s.toLowerCase().startsWith(q);
    return people
      .filter((p) => !q || starts(p.handle) || starts(p.name) || p.name.toLowerCase().includes(` ${q}`))
      .sort((a, b) => Number(!starts(tagOf(a))) - Number(!starts(tagOf(b))) || tagOf(a).localeCompare(tagOf(b)))
      .slice(0, 6);
  }, [mention?.start, mention?.query, dismissed, people]);

  useEffect(() => setActive(0), [mention?.query]);

  const pick = (p: Person) => {
    if (!mention) return;
    const before = text.slice(0, mention.start) + `@${tagOf(p)} `;
    const next = before + text.slice(caret).replace(/^\S*/, '').replace(/^ /, '');
    setText(next);
    setCaret(before.length);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(before.length, before.length);
    });
  };

  const send = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(undefined);
    try {
      await api.send(chatId, value, threadId);
      setText('');
      setCaret(0);
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="relative border-t border-zinc-800 p-2">
      {suggestions.length > 0 && (
        <ul className="absolute inset-x-2 bottom-full mb-1 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-xl">
          {suggestions.map((p, i) => (
            <li key={p.id}>
              <button
                type="button"
                onMouseDown={(e) => (e.preventDefault(), pick(p))}
                onMouseEnter={() => setActive(i)}
                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${i === active ? 'bg-sky-600/30' : ''}`}
              >
                <span className="font-medium">@{tagOf(p)}</span>
                {p.name !== tagOf(p) && <span className="truncate text-zinc-400">{p.name}</span>}
                {p.bot && <span className="ml-auto rounded bg-zinc-700 px-1.5 text-[10px] uppercase text-zinc-300">app</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mb-1 text-xs text-red-400">{error}</p>}
      <textarea
        ref={input}
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setCaret(e.target.selectionStart);
          setDismissed(undefined);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (suggestions.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const d = e.key === 'ArrowDown' ? 1 : -1;
              setActive((a) => (a + d + suggestions.length) % suggestions.length);
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              pick(suggestions[active]);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setDismissed(mention?.start);
              return;
            }
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        rows={2}
        placeholder={`${threadId ? "Responder na thread" : "Responder"}… (Enter envia, Shift+Enter quebra linha, @ menciona)`}
        className="w-full resize-none rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
      />
    </div>
  );
}
