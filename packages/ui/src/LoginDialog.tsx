import { useEffect, useState } from 'react';
import { api, NETWORKS, type Account } from './api';

const COPY = {
  phone: {
    title: 'Seu número de telefone',
    help: 'Com código do país, ex.: +5511999999999',
    placeholder: '+55 11 99999-9999',
    type: 'tel',
  },
  code: {
    title: 'Código de login',
    help: 'O Telegram enviou um código para o seu app (ou por SMS).',
    placeholder: '12345',
    type: 'text',
  },
  password: {
    title: 'Senha de verificação em duas etapas',
    help: 'A senha 2FA da sua conta.',
    placeholder: 'Senha',
    type: 'password',
  },
} as const;

/** Answers the login prompt an account publishes while its status is 'login'. */
export function LoginDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const prompt = account.login!;
  const copy = COPY[prompt.step];
  const [value, setValue] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();

  // Every new prompt (next step, or the same step again after an error)
  // arrives as a fresh account object: clear the field.
  useEffect(() => {
    setValue('');
    setSending(false);
  }, [account]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setSending(true);
    setError(undefined);
    try {
      await api.submitLogin(account.id, value);
    } catch (err) {
      setError(String(err));
      setSending(false);
    }
  };

  const editPhone = async () => {
    setError(undefined);
    try {
      await api.restartLogin(account.id);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-96 rounded-xl border border-zinc-700 bg-zinc-900 p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center gap-2 text-sm text-zinc-400">
          <span className="size-2.5 rounded-full" style={{ background: NETWORKS[account.network].color }} />
          Conectar {NETWORKS[account.network].label}
        </div>
        <h2 className="text-lg font-semibold">{copy.title}</h2>
        <p className="mt-1 text-sm text-zinc-400">{copy.help}</p>
        {prompt.step === 'code' && (
          <p className="mt-2 text-sm text-zinc-300">
            Enviado para <span className="font-medium tabular-nums">{prompt.phone}</span>
            {' · '}
            <button type="button" onClick={editPhone} className="text-sky-400 hover:underline">
              Editar número
            </button>
          </p>
        )}
        {prompt.hint && <p className="mt-1 text-sm text-zinc-400">Dica: {prompt.hint}</p>}
        <input
          autoFocus
          type={copy.type}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={copy.placeholder}
          autoComplete={prompt.step === 'code' ? 'one-time-code' : 'off'}
          className="mt-4 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 focus:border-sky-500 focus:outline-none"
        />
        {(prompt.error || error) && <p className="mt-2 text-sm text-red-400">{prompt.error ?? error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm text-zinc-400 hover:text-zinc-100">
            Depois
          </button>
          <button
            disabled={sending || !value.trim()}
            className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
          >
            {sending ? 'Enviando…' : 'Continuar'}
          </button>
        </div>
      </form>
    </div>
  );
}
