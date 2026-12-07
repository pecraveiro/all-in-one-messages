import { useState } from 'react';
import { api } from '../api';

export function Composer({ chatId, autoFocus }: { chatId: string; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();

  const send = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError(undefined);
    try {
      await api.send(chatId, value);
      setText('');
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="border-t border-zinc-800 p-2">
      {error && <p className="mb-1 text-xs text-red-400">{error}</p>}
      <textarea
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            send();
          }
        }}
        rows={2}
        placeholder="Responder… (Enter envia, Shift+Enter quebra linha)"
        className="w-full resize-none rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
      />
    </div>
  );
}
