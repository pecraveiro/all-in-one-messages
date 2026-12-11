import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DemoConnector } from './connectors/demo.js';
import { SlackConnector } from './connectors/slack.js';
import { TelegramConnector } from './connectors/telegram.js';
import { WhatsAppConnector } from './connectors/whatsapp.js';
import type { Connector } from './connectors/types.js';
import { Hub } from './hub.js';
import { createServer } from './server.js';
import { Store } from './store/db.js';

// Credentials live in the repo-root .env (git-ignored). Real env vars win.
try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // No .env: only the connectors configured through the environment start.
}

const dataDir = process.env.ALLINONE_DATA ?? join(homedir(), '.allinone');
mkdirSync(dataDir, { recursive: true });

const store = new Store(join(dataDir, 'allinone.db'));
const hub = new Hub(store);
const app = await createServer(hub, store, { mediaDir: join(dataDir, 'media') });

const port = Number(process.env.PORT ?? 4317);
await app.listen({ host: '127.0.0.1', port });

const connectors: Connector[] = [];
if (process.env.TELEGRAM_API_ID && process.env.TELEGRAM_API_HASH) {
  connectors.push(
    new TelegramConnector({
      apiId: Number(process.env.TELEGRAM_API_ID),
      apiHash: process.env.TELEGRAM_API_HASH,
      sessionFile: join(dataDir, 'telegram.session'),
    }),
  );
}
if (process.env.SLACK_USER_TOKEN && process.env.SLACK_APP_TOKEN) {
  connectors.push(new SlackConnector({ userToken: process.env.SLACK_USER_TOKEN, appToken: process.env.SLACK_APP_TOKEN }));
}
// WhatsApp is unofficial (Baileys) and off unless asked for: WHATSAPP=1.
if (process.env.WHATSAPP === '1') {
  connectors.push(new WhatsAppConnector({ dir: join(dataDir, 'whatsapp') }));
}
// The demo network fills the UI when nothing real is configured; force it with ALLINONE_DEMO=1/0.
const demo = process.env.ALLINONE_DEMO ?? (connectors.length ? '0' : '1');
// It shows up as one fake account per network; ALLINONE_DEMO_LANG=pt switches its content to Portuguese.
if (demo === '1') {
  const lang = process.env.ALLINONE_DEMO_LANG === 'pt' ? 'pt' : 'en';
  connectors.push(
    new DemoConnector('aurora', 9_000, { network: 'whatsapp', lang }),
    new DemoConnector('aurora', 13_000, { network: 'slack', lang }),
    new DemoConnector('aurora', 17_000, { network: 'telegram', lang }),
  );
}

for (const c of connectors) {
  hub.add(c).catch((e) => app.log.error(e, `failed to start ${c.account.id}`));
}

const shutdown = async () => {
  await hub.shutdown();
  await app.close();
  store.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
