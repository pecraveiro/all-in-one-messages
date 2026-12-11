import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type Person } from '../api';
import { useI18n } from '../i18n';
import { TOUCH_QUERY, useMediaQuery } from '../media';
import { draftKey, loadDraftFiles, loadDraftText, saveDraftFiles, saveDraftText } from '../drafts';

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

/** Same limit as the core's upload endpoint. */
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const sizeLabel = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** The "@query" being typed right before the caret, if any. */
function mentionAt(text: string, caret: number) {
  const m = /(^|[\s(])@([^\s@]*)$/.exec(text.slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2].toLowerCase() } : undefined;
}

type ComposerProps = { chatId: string; threadId?: string; autoFocus?: boolean };

/** Reply box; one instance per conversation/thread so each keeps its own draft. */
export function Composer(props: ComposerProps) {
  const key = draftKey(props.chatId, props.threadId);
  return <DraftComposer key={key} draft={key} {...props} />;
}

function DraftComposer({ chatId, threadId, autoFocus, draft }: ComposerProps & { draft: string }) {
  const [text, setText] = useState(() => loadDraftText(draft));
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [people, setPeople] = useState<Person[]>([]);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number>();
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const filesLoaded = useRef(false);
  const { t } = useI18n();
  // On touch keyboards Enter adds a line; the send button sends.
  const touch = useMediaQuery(TOUCH_QUERY);

  // Keep the draft across reloads: text right away, files once the stored ones are read.
  useEffect(() => saveDraftText(draft, text), [draft, text]);
  useEffect(() => {
    let alive = true;
    loadDraftFiles(draft).then((stored) => {
      if (!alive) return;
      filesLoaded.current = true;
      // Always a new array, so files attached while loading get saved too.
      setFiles((cur) => [...stored, ...cur]);
    });
    return () => {
      alive = false;
    };
  }, [draft]);
  useEffect(() => {
    if (filesLoaded.current) saveDraftFiles(draft, files);
  }, [draft, files]);

  const addFiles = (list: Iterable<File>) => {
    const added = [...list];
    const big = added.filter((f) => f.size > MAX_FILE_BYTES);
    setError(big.length ? t.fileTooBig(big.map((f) => f.name).join(', ')) : undefined);
    setFiles((cur) => [...cur, ...added.filter((f) => f.size <= MAX_FILE_BYTES)]);
    input.current?.focus();
  };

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
    if ((!value && !files.length) || sending) return;
    setSending(true);
    setError(undefined);
    try {
      if (files.length) {
        // The text goes as the first file's caption; files leave the list as they are sent.
        for (const [i, file] of files.entries()) {
          await api.sendFile(chatId, file, { caption: i === 0 ? value : undefined, threadId });
          setFiles((cur) => cur.filter((f) => f !== file));
          if (i === 0) (setText(''), setCaret(0));
        }
      } else {
        await api.send(chatId, value, threadId);
        setText('');
        setCaret(0);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={`relative border-t p-2 ${dragging ? 'border-sky-500 bg-sky-500/10' : 'border-zinc-800'}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        addFiles(e.dataTransfer.files);
      }}
    >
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
      {files.length > 0 && (
        <ul className="mb-1.5 flex flex-wrap gap-1.5">
          {files.map((f, i) => (
            <li key={i} className="flex max-w-full items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 py-1 pl-2 pr-1 text-xs">
              <span aria-hidden>{f.type.startsWith('image/') ? '🖼️' : '📎'}</span>
              <span className="truncate">{f.name || t.file}</span>
              <span className="shrink-0 text-zinc-500">{sizeLabel(f.size)}</span>
              <button
                type="button"
                disabled={sending}
                onClick={() => setFiles((cur) => cur.filter((x) => x !== f))}
                className="shrink-0 rounded px-1 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100 disabled:opacity-40"
                aria-label={t.removeFile(f.name)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-1.5">
      <button
        type="button"
        onClick={() => picker.current?.click()}
        disabled={sending}
        title={t.attachFile}
        aria-label={t.attachFile}
        className="mb-0.5 shrink-0 rounded-md p-2 md:p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 disabled:opacity-40"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
        </svg>
      </button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />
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
        onPaste={(e) => {
          const pasted = [...e.clipboardData.files];
          if (!pasted.length) return;
          e.preventDefault();
          // Screenshots come in as "image.png": give them a distinct name.
          addFiles(pasted.map((f) => (f.name === 'image.png' ? new File([f], `${t.pastedPrefix}-${Date.now()}.png`, { type: f.type }) : f)));
        }}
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
          if (e.key === 'Enter' && !e.shiftKey && !touch) {
            e.preventDefault();
            send();
          }
        }}
        rows={2}
        placeholder={files.length ? t.captionPlaceholder : threadId ? t.replyThreadPlaceholder : t.replyPlaceholder}
        title={touch ? undefined : t.keyboardHint}
        enterKeyHint={touch ? 'enter' : 'send'}
        className="min-w-0 flex-1 resize-none rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-base md:text-sm placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
      />
      <button
        type="button"
        onClick={send}
        disabled={sending || (!text.trim() && !files.length)}
        title={t.send}
        aria-label={t.send}
        className="mb-0.5 shrink-0 rounded-md bg-sky-600 p-2 text-white hover:bg-sky-500 disabled:bg-zinc-800 disabled:text-zinc-500 md:p-1.5"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
        </svg>
      </button>
      </div>
      {!touch && <p className="mt-1 hidden px-1 text-[11px] text-zinc-600 md:block">{t.keyboardHint}</p>}
      {sending && files.length > 0 && <p className="mt-1 text-xs text-zinc-500">{t.sendingFiles(files.length)}</p>}
    </div>
  );
}
