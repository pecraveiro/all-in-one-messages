<div align="center">

<img src="packages/ui/public/favicon.svg" width="72" alt="AllInOne logo" />

# AllInOne

**All your messages in one place.**
Telegram, Slack and WhatsApp side by side, in TweetDeck-style columns, running 100% on your machine.

[![Node.js](https://img.shields.io/badge/node-%E2%89%A522.13-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Local-first](https://img.shields.io/badge/local--first-no%20cloud-10b981)](#-privacy)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ff69b4)](#-contributing)

**English** · [Português (Brasil)](README.pt-BR.md)

<img src="docs/screenshots/en/desktop.png" alt="AllInOne on the desktop: WhatsApp customers, the Slack team and Telegram suppliers side by side" />

</div>

---

## ✨ Why AllInOne?

You have a team on Slack, family on WhatsApp and communities on Telegram. That means three apps, three sets of notifications and three places to forget to answer.

AllInOne puts everything on **one screen**, in columns you choose, like TweetDeck did for Twitter:

- 📥 **One inbox for every network.** See "everything recent", "unread only" or "direct messages only" across all accounts at once.
- 🧱 **Columns you build.** Pin a whole network, a kind of chat (DMs, groups, channels) or a single conversation as a column.
- 💬 **Reply without switching apps.** Text, files, @mentions and Slack threads, straight from the column or the side panel.
- 🔒 **Local-first.** Nothing goes to a third-party server. Each person uses their own accounts, and credentials never leave the computer.
- 📱 **Any screen.** A wide multi-column desktop, a tablet with a side drawer, or a phone with swipeable columns.
- 🌎 **English and Portuguese (Brazil)**, switchable with one click.

## 📸 A day at a small business

Meet a coffee roastery. The **customers and the family** write on **WhatsApp**, the **team** works on **Slack**, and **suppliers and local shop owners** are on **Telegram**. Without AllInOne, the owner juggles three apps. With it:

- a customer asks about order #4821 on WhatsApp, and right next to it, on Slack, logistics confirms that order is in today's shipment;
- the sales team celebrates a new wholesale client while the bakery asks for its invoice;
- the coffee supplier confirms the next delivery and the family plans Sunday lunch, all on the same screen;
- the **Unread** column shows, across every app, who is still waiting for an answer.

<div align="center">
<img src="docs/screenshots/en/desktop-chat.png" alt="Replying to a WhatsApp customer without leaving the Slack and Telegram columns" />
<br /><sub>Reply to a customer on WhatsApp without losing sight of the team and the suppliers.</sub>
<br /><br />
<table>
  <tr>
    <td align="center"><img src="docs/screenshots/en/mobile-chatlist.png" width="240" alt="Every chat from every app on a phone" /><br /><sub>Every chat, every app</sub></td>
    <td align="center"><img src="docs/screenshots/en/mobile-columns.png" width="240" alt="Columns on a phone" /><br /><sub>Swipe between columns</sub></td>
    <td align="center"><img src="docs/screenshots/en/mobile-chat.png" width="240" alt="Conversation on a phone" /><br /><sub>Full-screen conversation</sub></td>
  </tr>
</table>
</div>

> The screenshots use the built-in demo: fake people and messages, no real accounts.

## 🚀 Quick start (2 minutes, no account needed)

**Requirement:** [Node.js](https://nodejs.org) **22.13 or newer** (it uses the built-in `node:sqlite`). Node 24 LTS is recommended.

```bash
git clone https://github.com/pecraveiro/all-in-one-messages.git
cd all-in-one-messages
npm install
npm run dev
```

Open **http://localhost:5173**. 🎉

With no network configured, **demo accounts for WhatsApp, Slack and Telegram** start automatically. They tell the coffee-roastery story above, and new messages keep arriving every few seconds, so you can try columns, the chat list and replies right away. Then connect your real accounts below.

> Prefer the demo in Portuguese? `ALLINONE_DEMO_LANG=pt npm run dev`

> The language follows your browser (Portuguese → PT-BR, anything else → English). Click `EN`/`PT` in the sidebar to switch.

## 🔌 Connecting your networks

All credentials go in a `.env` file at the **project root**. It is already in `.gitignore`. Restart `npm run dev` after changing it.

### Telegram

1. Go to **https://my.telegram.org** → *API development tools* and create an app (any name).
2. Copy the `api_id` and `api_hash` into `.env`:

   ```env
   TELEGRAM_API_ID=1234567
   TELEGRAM_API_HASH=0123456789abcdef0123456789abcdef
   ```

3. Run `npm run dev`. The UI asks for your **phone number**, the **code** Telegram sends you and, if you use one, your **2FA password**.

The session is saved to `~/.allinone/telegram.session` (permission `600`). To log out, delete that file.

### Slack

AllInOne connects as **you** (a user token), so you see the same channels and DMs you see in Slack.

1. Go to **https://api.slack.com/apps** → *Create New App* → **From a manifest**, pick your workspace and paste:

   ```yaml
   display_information:
     name: AllInOne
   oauth_config:
     scopes:
       user:
         - channels:history
         - channels:read
         - groups:history
         - groups:read
         - im:history
         - im:read
         - mpim:history
         - mpim:read
         - users:read
         - chat:write
         - files:read
         - files:write
   settings:
     event_subscriptions:
       user_events:
         - message.channels
         - message.groups
         - message.im
         - message.mpim
     socket_mode_enabled: true
   ```

   > Optional: add `channels:write`, `groups:write`, `im:write` and `mpim:write` so that "marked as read" in AllInOne also syncs back to Slack.

2. **Install App** → install to the workspace and copy the **User OAuth Token** (`xoxp-…`).
3. **Basic Information** → *App-Level Tokens* → create one with the `connections:write` scope (`xapp-…`).
4. Add both to `.env`:

   ```env
   SLACK_USER_TOKEN=xoxp-...
   SLACK_APP_TOKEN=xapp-...
   ```

### WhatsApp (optional)

WhatsApp uses [Baileys](https://github.com/WhiskeySockets/Baileys), an **unofficial** client that links AllInOne as a device, like WhatsApp Web. It is off by default:

```env
WHATSAPP=1
```

On the next start a dialog shows a **QR code**. On your phone, open **WhatsApp → Settings → Linked devices → Link a device** and scan it. You can also link **with your phone number** using a pairing code. The session is saved to `~/.allinone/whatsapp`, and you can disconnect it any time under *Linked devices*.

> ⚠️ Unofficial clients go against WhatsApp's terms and can, in rare cases, get a number banned. Use it at your own risk, preferably not on a number you can't afford to lose.

## 🧭 How to use it

| Where | What you can do |
|---|---|
| **Left rail** (bottom bar on phones) | 💬 show or hide the chat list · ➕ add a column · jump to any column · see each account's status · switch language (`EN`/`PT`) |
| **Chat list** | Search with or without accents · filter by *All*, *Unread* or network · collapse sections · Slack-style channels and DMs, Telegram-style previews |
| **Columns** | Presets: *Recent*, *Unread*, *Direct messages*, *Groups*, *Channels*, or a single network · move them left and right · remove them · *Load more* for older messages |
| **Conversation panel** | Full history · Slack threads (`💬 N replies`) · **Pin as column** turns the chat into its own column |
| **Reply box** | Attach with 📎, drag and drop, or paste a screenshot (up to 100 MB) · `@` suggests people · drafts (text **and** files) survive a reload |

**Keyboard shortcuts**

| Key | Action |
|---|---|
| `Enter` | Send |
| `Shift` + `Enter` | New line |
| `@` | Mention someone (`↑` `↓` to choose, `Enter`/`Tab` to insert, `Esc` to dismiss) |
| `Esc` in search | Clear the search |

> On touch screens `Enter` adds a new line, and the ➤ button sends.

**On a phone or tablet:** columns fill the screen and you **swipe sideways** between them (the shortcuts in the bottom bar jump straight to one). The chat list and conversations open full screen, with ← to go back. On tablets the conversation opens as a drawer over the columns.

> By default the app only listens on `127.0.0.1`, so it is reachable from **this computer only**. The responsive layout also makes it work well in a narrow side window.

## ⚙️ Configuration

| Variable | Default | What it does |
|---|---|---|
| `TELEGRAM_API_ID` / `TELEGRAM_API_HASH` | – | Turns on Telegram |
| `SLACK_USER_TOKEN` / `SLACK_APP_TOKEN` | – | Turns on Slack |
| `WHATSAPP` | `0` | `1` turns on WhatsApp |
| `ALLINONE_DEMO` | `1` with no network, else `0` | Forces the demo accounts on (`1`) or off (`0`) |
| `ALLINONE_DEMO_LANG` | `en` | Language of the demo messages (`en` or `pt`) |
| `ALLINONE_DATA` | `~/.allinone` | Where the database, sessions and media cache live |
| `PORT` | `4317` | Port of the local core API |

## 🔒 Privacy

- **Nothing in the cloud.** The core talks straight to Telegram, Slack and WhatsApp from your machine. No AllInOne servers, no telemetry.
- **Local storage:** messages in SQLite (`~/.allinone/allinone.db`), sessions with restricted permissions, and avatars and media in a local cache.
- **Bound to `127.0.0.1`:** the API and the UI aren't exposed to your network.
- To wipe everything, delete the `~/.allinone` folder.

## 🏗️ Architecture

```
┌──────────────── your machine ────────────────┐
│                                              │
│  UI (React + Vite + Tailwind)  :5173         │
│        │  HTTP /api  +  WebSocket /ws        │
│        ▼                                     │
│  Core (Node + Fastify)          :4317        │
│   ├─ Hub ── live events ──► UI               │
│   ├─ Store (node:sqlite)                     │
│   └─ Connectors                              │
│       ├─ Telegram  (GramJS / MTProto)        │
│       ├─ Slack     (Web API + Socket Mode)   │
│       ├─ WhatsApp  (Baileys)                 │
│       └─ Demo                                │
└──────────────────────────────────────────────┘
```

- `packages/core`: connectors, SQLite storage and the local API.
  - `src/model.ts`: the unified model (`Account`, `Chat`, `Message`, `Column`), shared with the UI.
  - `src/connectors/types.ts`: the interface every connector implements. **Adding a new network starts here.**
  - `src/hub.ts`: wires the connectors to the store and broadcasts live events.
- `packages/ui`: columns, chat list, conversation panel and reply box.
  - `src/i18n.tsx`: all UI text, in English and Portuguese.

### Scripts

```bash
npm run dev        # core + UI with hot reload
npm test           # core tests (vitest)
npm run typecheck  # core + UI
npm run build      # production build
```

## 🗺️ Roadmap

- [x] Core, storage, API, WebSocket, columns and demo accounts
- [x] Telegram: login, chats, history, real time, replies, mark as read
- [x] Slack: channels, DMs, threads, edits, deletes, files, mentions
- [x] WhatsApp (optional): QR code or phone-number pairing
- [x] File upload, drafts, avatars, rich text
- [x] Responsive layout (phone, tablet, desktop) and EN / PT-BR
- [ ] Drag-and-drop columns
- [ ] Desktop notifications
- [ ] Desktop app (Electron) with credentials in the system keychain
- [ ] More networks (Discord, Microsoft Teams, Signal…)

Have an idea? [Open an issue](https://github.com/pecraveiro/all-in-one-messages/issues). 💡

## 🤝 Contributing

Contributions are very welcome, especially **new connectors** and **translations**.

1. Fork the repo and create a branch: `git checkout -b my-feature`
2. Run `npm test` and `npm run typecheck`
3. Open a Pull Request describing the what and the why

To add a language, copy the `en` dictionary in `packages/ui/src/i18n.tsx`, translate it and add it to `LANGS`.

## ⭐ Like it?

If AllInOne saves you from juggling three apps, **leave a star** ⭐. It helps other people find the project and keeps it going.

[![Star History Chart](https://api.star-history.com/svg?repos=pecraveiro/all-in-one-messages&type=Date)](https://star-history.com/#pecraveiro/all-in-one-messages&Date)

---

<sub>AllInOne is not affiliated with Telegram, Slack, WhatsApp or Meta. All trademarks belong to their owners.</sub>
