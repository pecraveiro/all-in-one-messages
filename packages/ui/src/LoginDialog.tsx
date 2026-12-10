import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, NETWORKS, type Account } from './api';
import { NetworkIcon } from './icons';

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
  const step = account.login!.step;
  return step === 'qr' || step === 'pairing' ? (
    <LinkDeviceDialog account={account} onClose={onClose} />
  ) : (
    <CodeLoginDialog account={account} onClose={onClose} />
  );
}

/** Linking WhatsApp as a device: scan a QR code, or type a pairing code on the phone. */
function LinkDeviceDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const prompt = account.login!;
  const [qrImage, setQrImage] = useState<string>();
  const [usePhone, setUsePhone] = useState(false);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // WhatsApp rotates the QR code every ~20s; each one arrives as a new prompt.
  useEffect(() => {
    if (!prompt.qr) return setQrImage(undefined);
    let alive = true;
    QRCode.toDataURL(prompt.qr, { margin: 1, width: 264, errorCorrectionLevel: 'L' }).then((url) => alive && setQrImage(url));
    return () => {
      alive = false;
    };
  }, [prompt.qr]);

  useEffect(() => setBusy(false), [account]);

  const requestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone.trim()) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.submitLogin(account.id, phone);
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  };

  const backToQr = async () => {
    setError(undefined);
    setUsePhone(false);
    try {
      await api.restartLogin(account.id);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/60" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-[420px] rounded-xl border border-zinc-700 bg-zinc-900 p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-2 text-sm text-zinc-400">
          <NetworkIcon network={account.network} size={16} />
          Conectar {NETWORKS[account.network].label}
        </div>

        {prompt.step === 'pairing' ? (
          <>
            <h2 className="text-lg font-semibold">Digite este código no celular</h2>
            <p className="mt-3 select-all rounded-lg bg-zinc-950 py-4 text-center font-mono text-3xl font-semibold tracking-[0.2em]">{prompt.code}</p>
            <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
              <li>
                No WhatsApp do celular ({prompt.phone}), abra <b>Configurações → Aparelhos conectados</b>.
              </li>
              <li>
                Toque em <b>Conectar aparelho</b> e depois em <b>Conectar com número de telefone</b>.
              </li>
              <li>Digite o código acima.</li>
            </ol>
            <button type="button" onClick={backToQr} className="mt-4 text-sm text-sky-400 hover:underline">
              Voltar para o QR code
            </button>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold">Escaneie com o WhatsApp</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
              <li>
                No celular, abra <b>WhatsApp → Configurações → Aparelhos conectados</b>.
              </li>
              <li>
                Toque em <b>Conectar aparelho</b> e aponte a câmera para o código.
              </li>
            </ol>
            <div className="mt-4 flex justify-center">
              <div className="flex size-[280px] items-center justify-center rounded-lg bg-white p-2">
                {qrImage ? <img src={qrImage} alt="QR code para conectar o WhatsApp" className="size-[264px]" /> : <span className="text-sm text-zinc-500">Gerando código…</span>}
              </div>
            </div>
            <p className="mt-2 text-center text-xs text-zinc-500">O código se renova sozinho a cada ~20 segundos.</p>

            {usePhone ? (
              <form onSubmit={requestCode} className="mt-4">
                <label className="text-sm text-zinc-300">Seu número, com DDI e DDD</label>
                <div className="mt-1 flex gap-2">
                  <input
                    autoFocus
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+55 11 99999-9999"
                    className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 focus:border-sky-500 focus:outline-none"
                  />
                  <button disabled={busy || !phone.trim()} className="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
                    {busy ? 'Gerando…' : 'Gerar código'}
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" onClick={() => setUsePhone(true)} className="mt-4 text-sm text-sky-400 hover:underline">
                Conectar com número de telefone
              </button>
            )}
          </>
        )}

        {(prompt.error || error) && <p className="mt-3 text-sm text-red-400">{prompt.error ?? error}</p>}
        <p className="mt-4 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
          O AllInOne entra como um aparelho conectado, igual ao WhatsApp Web. A conexão não é oficial do WhatsApp; a sessão fica só
          neste computador. Você pode desconectar a qualquer momento em Aparelhos conectados.
        </p>
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm text-zinc-400 hover:text-zinc-100">
            Depois
          </button>
        </div>
      </div>
    </div>
  );
}

function CodeLoginDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const prompt = account.login!;
  const copy = COPY[prompt.step as keyof typeof COPY];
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
          <NetworkIcon network={account.network} size={16} />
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
