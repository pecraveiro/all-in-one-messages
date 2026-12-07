# AllInOne

Telegram, Slack e WhatsApp num só lugar, em colunas estilo TweetDeck. Roda **localmente**: cada pessoa usa as próprias contas, e nenhuma credencial sai da máquina.

## Rodando

```bash
npm install
npm run dev        # core em 127.0.0.1:4317 + UI em http://localhost:5173
```

### Telegram

Crie um app em https://my.telegram.org (API development tools) e coloque no `.env` da raiz:

```
TELEGRAM_API_ID=...
TELEGRAM_API_HASH=...
```

No primeiro `npm run dev`, a UI pede telefone, código e senha 2FA (se houver). A sessão fica em `~/.allinone/telegram.session` (permissão 600); para deslogar, apague esse arquivo.

### Slack

Crie um app em https://api.slack.com/apps com **Paste a manifest** (escopos de *usuário* `channels/groups/im/mpim:history` e `:read`, `users:read`, `chat:write`, `files:read`; `user_events` `message.*`; Socket Mode ligado). Depois:

```
SLACK_USER_TOKEN=xoxp-...   # Install App → User OAuth Token
SLACK_APP_TOKEN=xapp-...    # Basic Information → App-Level Tokens (connections:write)
```

### Demo

Sem nenhuma rede configurada, um conector **Demo** gera mensagens falsas a cada 7s. Force com `ALLINONE_DEMO=1` (ou desligue com `0`). Os dados ficam em `~/.allinone/allinone.db` (mude com `ALLINONE_DATA`).

```bash
npm test           # testes do core (vitest)
npm run typecheck
```

## Estrutura

- `packages/core`: Node + TypeScript. Conectores, armazenamento SQLite (`node:sqlite`) e API local (Fastify + WebSocket).
  - `src/model.ts`: o modelo unificado (Account, Chat, Message, Column), compartilhado com a UI.
  - `src/connectors/types.ts`: a interface que todo conector implementa.
  - `src/hub.ts`: liga os conectores ao store e transmite eventos ao vivo.
- `packages/ui`: React + Vite + Tailwind. Colunas, painel de conversa e caixa de resposta.

## Roadmap

1. ✅ Esqueleto: core, store, API, WebSocket, colunas, conector demo
2. ✅ Telegram (GramJS): login, chats, histórico, tempo real, responder, marcar como lido
3. ✅ Slack (user token + Socket Mode): canais, DMs, tempo real, edições, exclusões, arquivos, responder
4. Colunas com drag & drop, notificações
5. Desktop (Electron) + Keychain
6. WhatsApp (Baileys, opcional, com risco de banimento)
