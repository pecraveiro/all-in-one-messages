import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, NETWORKS, type Account } from './api';
import { NetworkIcon } from './icons';
import { useI18n } from './i18n';

const copyFor = (t: ReturnType<typeof useI18n>['t'], step: 'phone' | 'code' | 'password') =>
  ({
    phone: { title: t.phoneTitle, help: t.phoneHelp, placeholder: t.phonePlaceholder, type: 'tel' },
    code: { title: t.codeTitle, help: t.codeHelp, placeholder: '12345', type: 'text' },
    password: { title: t.passwordTitle, help: t.passwordHelp, placeholder: t.passwordPlaceholder, type: 'password' },
  })[step];

/** Dialog shell: centred card on larger screens, full-width sheet with scrolling on phones. */
const OVERLAY = 'fixed inset-0 z-40 flex items-end justify-center overflow-y-auto bg-black/60 sm:items-center sm:p-4';
const CARD =
  'w-full rounded-t-2xl border border-zinc-700 bg-zinc-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-xl sm:p-6';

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
  const { t } = useI18n();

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
    <div className={OVERLAY} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={`${CARD} sm:max-w-[420px]`}>
        <div className="mb-4 flex items-center gap-2 text-sm text-zinc-400">
          <NetworkIcon network={account.network} size={16} />
          {t.connectTo(NETWORKS[account.network].label)}
        </div>

        {prompt.step === 'pairing' ? (
          <>
            <h2 className="text-lg font-semibold">{t.pairingTitle}</h2>
            <p className="mt-3 select-all rounded-lg bg-zinc-950 py-4 text-center font-mono text-3xl font-semibold tracking-[0.2em]">{prompt.code}</p>
            <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
              <li>{t.pairingStep1(prompt.phone)}</li>
              <li>{t.pairingStep2}</li>
              <li>{t.pairingStep3}</li>
            </ol>
            <button type="button" onClick={backToQr} className="mt-4 text-sm text-sky-400 hover:underline">
              {t.backToQr}
            </button>
          </>
        ) : (
          <>
            <h2 className="text-lg font-semibold">{t.scanTitle}</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
              <li>{t.scanStep1}</li>
              <li>{t.scanStep2}</li>
            </ol>
            <div className="mt-4 flex justify-center">
              <div className="flex aspect-square w-full max-w-[280px] items-center justify-center rounded-lg bg-white p-2">
                {qrImage ? <img src={qrImage} alt={t.qrAlt} className="aspect-square w-full" /> : <span className="text-sm text-zinc-500">{t.generatingCode}</span>}
              </div>
            </div>
            <p className="mt-2 text-center text-xs text-zinc-500">{t.qrRefresh}</p>

            {usePhone ? (
              <form onSubmit={requestCode} className="mt-4">
                <label className="text-sm text-zinc-300">{t.yourNumber}</label>
                <div className="mt-1 flex gap-2">
                  <input
                    autoFocus
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={t.phonePlaceholder}
                    className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-base sm:text-sm focus:border-sky-500 focus:outline-none"
                  />
                  <button disabled={busy || !phone.trim()} className="shrink-0 rounded-md bg-sky-600 px-3 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50">
                    {busy ? t.generating : t.generate}
                  </button>
                </div>
              </form>
            ) : (
              <button type="button" onClick={() => setUsePhone(true)} className="mt-4 text-sm text-sky-400 hover:underline">
                {t.linkWithPhone}
              </button>
            )}
          </>
        )}

        {(prompt.error || error) && <p className="mt-3 text-sm text-red-400">{prompt.error ?? error}</p>}
        <p className="mt-4 border-t border-zinc-800 pt-3 text-xs text-zinc-500">
          {t.whatsappDisclaimer}
        </p>
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm text-zinc-400 hover:text-zinc-100">
            {t.later}
          </button>
        </div>
      </div>
    </div>
  );
}

function CodeLoginDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const prompt = account.login!;
  const { t } = useI18n();
  const copy = copyFor(t, prompt.step as 'phone' | 'code' | 'password');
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
    <div className={OVERLAY} onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className={`${CARD} sm:max-w-sm`}>
        <div className="mb-4 flex items-center gap-2 text-sm text-zinc-400">
          <NetworkIcon network={account.network} size={16} />
          {t.connectTo(NETWORKS[account.network].label)}
        </div>
        <h2 className="text-lg font-semibold">{copy.title}</h2>
        <p className="mt-1 text-sm text-zinc-400">{copy.help}</p>
        {prompt.step === 'code' && (
          <p className="mt-2 text-sm text-zinc-300">
            {t.sentTo} <span className="font-medium tabular-nums">{prompt.phone}</span>
            {' · '}
            <button type="button" onClick={editPhone} className="text-sky-400 hover:underline">
              {t.editNumber}
            </button>
          </p>
        )}
        {prompt.hint && <p className="mt-1 text-sm text-zinc-400">{t.hint} {prompt.hint}</p>}
        <input
          autoFocus
          type={copy.type}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={copy.placeholder}
          autoComplete={prompt.step === 'code' ? 'one-time-code' : 'off'}
          className="mt-4 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-base sm:text-sm focus:border-sky-500 focus:outline-none"
        />
        {(prompt.error || error) && <p className="mt-2 text-sm text-red-400">{prompt.error ?? error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-2 text-sm text-zinc-400 hover:text-zinc-100">
            {t.later}
          </button>
          <button
            disabled={sending || !value.trim()}
            className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500 disabled:opacity-50"
          >
            {sending ? t.sending : t.continue}
          </button>
        </div>
      </form>
    </div>
  );
}
