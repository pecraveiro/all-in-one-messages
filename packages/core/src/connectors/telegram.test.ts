import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Account } from '../model.js';

// Fake GramJS client whose start() follows the real signInUser flow:
// ask the phone, ask the code, and go back to the phone when the code
// callback rejects with errorMessage RESTART_AUTH.
const sentCodesTo: string[] = [];

vi.mock('telegram', () => {
  class TelegramClient {
    session = { save: () => 'saved-session' };
    setLogLevel() {}
    async connect() {}
    async checkAuthorization() {
      return false;
    }
    async getMe() {
      return { firstName: 'Ana' };
    }
    addEventHandler() {}
    async destroy() {}
    async start(params: { phoneNumber: () => Promise<string>; phoneCode: () => Promise<string> }) {
      for (;;) {
        const phone = await params.phoneNumber();
        sentCodesTo.push(phone);
        try {
          await params.phoneCode();
          return;
        } catch (err) {
          if ((err as { errorMessage?: string }).errorMessage === 'RESTART_AUTH') continue;
          throw err;
        }
      }
    }
  }
  return { TelegramClient, Api: {}, utils: {} };
});
vi.mock('telegram/events/index.js', () => ({ NewMessage: class {}, Raw: class {} }));
vi.mock('telegram/extensions/Logger.js', () => ({ LogLevel: { ERROR: 'error' } }));
vi.mock('telegram/sessions/index.js', () => ({ StringSession: class {} }));

const { TelegramConnector } = await import('./telegram.js');

const nextStatus = (c: InstanceType<typeof TelegramConnector>, pred: (a: Account) => boolean) =>
  new Promise<Account>((resolve) => c.on('status', (a) => pred(a) && resolve(a)));

describe('TelegramConnector login', () => {
  it('lets the user go back from the code step and fix the phone', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'allinone-tg-'));
    const c = new TelegramConnector({ apiId: 1, apiHash: 'x', sessionFile: join(dir, 's') });

    let prompt = nextStatus(c, (a) => a.login?.step === 'phone');
    await c.connect();
    await prompt;

    prompt = nextStatus(c, (a) => a.login?.step === 'code');
    c.submitLogin('+55 wrong');
    expect((await prompt).login).toMatchObject({ step: 'code', phone: '+55 wrong' });

    prompt = nextStatus(c, (a) => a.login?.step === 'phone');
    c.restartLogin();
    await prompt;

    prompt = nextStatus(c, (a) => a.login?.step === 'code');
    c.submitLogin('+55 right');
    expect((await prompt).login?.phone).toBe('+55 right');

    const connected = nextStatus(c, (a) => a.status === 'connected');
    c.submitLogin('12345');
    expect((await connected).label).toBe('Telegram (Ana)');
    expect(sentCodesTo).toEqual(['+55 wrong', '+55 right']);
  });

  it('refuses to edit the phone outside the code step', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'allinone-tg-'));
    const c = new TelegramConnector({ apiId: 1, apiHash: 'x', sessionFile: join(dir, 's') });
    const prompt = nextStatus(c, (a) => a.login?.step === 'phone');
    await c.connect();
    await prompt;
    expect(() => c.restartLogin()).toThrow(/etapa do código/);
  });
});
