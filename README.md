<div align="center">

<img src="nori-logo.png" alt="Nori" width="160" />

# Nori

**An infinite canvas your team shares live, with an AI copilot that works on it with you.**

Drop cards, sketch, group things in frames and connect them. Or ask Copilot to draw the whole diagram. Everyone on the canvas sees every change as it happens.

**[Open Nori](https://nori.aryanul.site)**

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Yjs](https://img.shields.io/badge/Yjs-CRDT-7C3AED)](https://yjs.dev)
[![Gemini](https://img.shields.io/badge/Gemini-Copilot-8E75B2?logo=googlegemini&logoColor=white)](https://ai.google.dev)
[![MCP](https://img.shields.io/badge/MCP-server-555)](https://modelcontextprotocol.io)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

<br/>

<img src="docs/images/hero.png" alt="Two people on one canvas with a mind map that Copilot made, and the shared Copilot chat beside it" width="920" />

</div>

---

## What is Nori?

Nori is a collaborative whiteboard in the spirit of FigJam and Miro, kept small and fast. Share a link and your team lands on the same canvas, each with their own cursor, colour and undo history.

Its copilot works on the canvas itself. It makes diagrams from normal, editable items, sees what you have selected, remembers what the team decided, and keeps each person's work separate. Other AI agents, such as Claude Code or Cursor, can join through MCP.

---

## 🤖 Copilot

<table>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/generate.png" alt="A region dragged out on the canvas with a prompt box under it" />
<br/>
<sub><b>Generate anywhere</b> (<code>G</code>). Click a spot or drag a region, then describe what you want: a mind map, flowchart, kanban board or sketch.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/chat-selection.png" alt="A selected card, with a table answering a question about it in the chat" />
<br/>
<sub><b>Chat with a selection</b> (<code>Cmd/Ctrl+J</code>). Copilot gets the text, arrows and layout, plus a picture of how it looks.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/copilot-working.png" alt="A dashed box labelled Copilot for Leo Park around a flowchart" />
<br/>
<sub><b>See where it works.</b> A label and a dashed box show everyone what Copilot is changing, and for whom.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/memory.png" alt="The memory window with a canvas summary and three remembered facts" />
<br/>
<sub><b>Memory.</b> Goals and decisions, plus a summary of the canvas. Edit or delete anything it has kept.</sub>
</td>
</tr>
</table>

- **One shared chat.** Everyone sees the same conversation, with names, as replies are typed out. Prompts queue and run one at a time, and finish even if you close the tab.
- **Your work stays yours.** Copilot knows who made what. "Tidy up the flowchart" means your flowchart; it changes a teammate's items only when asked to.
- **Diagrams stay readable.** Ask it to expand a flow and the whole diagram is laid out again, in the same direction.
- **One-click undo** for each request, without touching anyone else's edits.
- **Memory that keeps up.** New decisions replace old ones, and a history shows what changed. Notes are stored with [mem0](https://github.com/mem0ai/mem0) in your own database.
- **Runs on Gemini's free tier.** At the per-minute limit it waits, then carries on.
- **Viewers can ask questions**, but Copilot won't edit the canvas for them.

### 🔌 Connect other AI agents (MCP)

<div align="center">
<img src="docs/images/mcp.png" alt="The Connect AI agents window with a hidden token and a Claude Code command" width="720" />
</div>

**Settings → Connect AI agents** creates a personal access token and gives you ready-to-paste setup for Claude Code, Cursor and other MCP clients, curl, TypeScript and Python. Agents get the canvas tools Copilot uses, act with your permissions, and their edits show up live. Tokens can be revoked at any time.

---

## ✨ The canvas

<div align="center">
<img src="docs/images/canvas-items.png" alt="A frame with two linked cards, two stickies, an image, a link preview and a pen drawing" width="820" />
</div>

| | |
|---|---|
| **Cards** | A title and text. |
| **Stickies** | Short coloured notes. |
| **Frames** | Regions that group items. Drag the frame and everything inside moves with it. |
| **Images** | Drop a file, paste from the clipboard, or upload. |
| **Links** | Paste a URL to get a preview. |
| **Drawings** | A freehand pen with smoothed strokes. |
| **Arrows** | Drag from the dot on an item's edge to another item. Arrows find their own way around whatever is in between. |
| **Comments** | A thread on any item. Resolve it when you're done. |

### 🌐 Working together
- **Live cursors** with everyone's real name and colour.
- **Edits that merge.** Changes sync through Yjs, a CRDT, over a Hocuspocus WebSocket.
- **Your own undo.** `Cmd/Ctrl+Z` reverses your edits, not someone else's.
- **Share links** for editing or viewing only. Regenerate a link to turn off the old one.
- **Activity feed** of who added, edited and commented on what.

### 🧭 Getting around
- Drag to pan, scroll to zoom, or use two fingers on a touch screen.
- **Command palette** (`Cmd/Ctrl+K`) and a [shortcut](#️-keyboard-shortcuts) for every tool.
- **Zen mode** (`Z`) hides everything but the canvas.
- **Light and dark themes**, or follow your system.
- **PNG export** of a selection or the whole canvas.
- **Templates:** blank, brainstorm or project roadmap, each with tips on your first visit.

---

## 🖼️ A closer look

<table>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/home.png" alt="The Nori home page with three templates" />
<br/>
<sub><b>Home.</b> Start blank, pick a template, or return to a workspace.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/roadmap.png" alt="A board with Backlog, In progress and Shipped columns" />
<br/>
<sub><b>Project roadmap template.</b> Three columns, ready to fill in.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/queue.png" alt="One prompt running and a second marked as queued" />
<br/>
<sub><b>Shared queue.</b> Two people asked at once; the second waits its turn.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/comments.png" alt="A comment thread open next to a card" />
<br/>
<sub><b>Comments.</b> Discuss an item right where it is.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/activity.png" alt="The activity feed beside a canvas" />
<br/>
<sub><b>Activity.</b> Catch up on what changed and who did it.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/share.png" alt="The share window with an edit link and the people who have access" />
<br/>
<sub><b>Share.</b> Edit or view-only links, and who has access.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/command-palette.png" alt="The command palette listing tools and Copilot actions" />
<br/>
<sub><b>Command palette.</b> Every action, from the keyboard.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/context-menu.png" alt="The right-click menu on a card" />
<br/>
<sub><b>Right-click menu.</b> Ask Copilot, comment, export or delete.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center" valign="top">
<img src="docs/images/zen.png" alt="A canvas with no toolbars" />
<br/>
<sub><b>Zen mode.</b> Just the canvas.</sub>
</td>
<td width="50%" align="center" valign="top">
<img src="docs/images/light.png" alt="The launch mind map in the light theme" />
<br/>
<sub><b>Light theme.</b> The same canvas, in daylight.</sub>
</td>
</tr>
</table>

---

## ⌨️ Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `V` | Select tool |
| `C` | Card |
| `S` | Sticky |
| `F` | Frame |
| `I` | Image |
| `L` | Link |
| `D` | Draw (pen) |
| `G` | Generate with Copilot |
| `Cmd/Ctrl + J` | Copilot sidebar |
| `Z` | Zen mode |
| `Shift + drag` | Box-select |
| `Shift + click` | Add to selection |
| `M` | Open thread on selected node |
| `Cmd/Ctrl + K` | Command palette |
| `Cmd/Ctrl + Z` | Undo |
| `Cmd/Ctrl + Shift + Z` | Redo |
| `Cmd/Ctrl + A` | Select all nodes |
| `Delete` / `Backspace` | Delete selection |
| `?` | Shortcuts overlay |
| `Esc` | Close overlay / clear selection |

---

## 🏗️ Architecture

```mermaid
flowchart LR
    B["Browser<br/>React 19, Zustand, Yjs"]
    N["Next.js app<br/>pages, sign-in, MCP endpoint"]
    H["Sync server<br/>Hocuspocus, Copilot agent"]
    M[("MongoDB")]
    G["Gemini API"]
    A["Other AI agents"]

    B <-->|"pages and actions"| N
    B <-->|"live edits and chat"| H
    A -->|"MCP"| N
    N -->|"agent edits"| H
    N <--> M
    H <--> M
    H --> G
```

The canvas lives in a Yjs document on the sync server, which saves it to MongoDB. Copilot runs on that same server.

| Layer | Tech |
|---|---|
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript 5, Tailwind v4, Framer Motion |
| **State** | Zustand store, Yjs for shared state, custom realtime hook bridging the two |
| **Realtime** | Hocuspocus server + provider over WebSocket, awareness for cursors |
| **AI** | Gemini through `@google/genai`, mem0 for memory, the MCP SDK, Streamdown for live markdown |
| **Layout** | dagre for flowcharts, plus a custom A* router for arrows |
| **Data** | MongoDB Atlas via Mongoose, with `nori` database |
| **Auth** | NextAuth v5 — Google OAuth, GitHub OAuth, email/password (bcrypt) |
| **3D ambient** | React Three Fiber for the home-page background only — the canvas itself is plain 2D |

### Copilot

The sync server runs the agent, right next to the live canvas document. Tools edit a store loaded from that document and the result is written straight back, so edits sync and undo like anyone else's. When the agent needs to see, it asks an open browser tab for a picture.

| File | Role |
|---|---|
| `src/lib/ai/model.ts` | Provider-neutral message, tool and event types, and the `ModelAdapter` interface |
| `src/lib/ai/gemini.ts` | The Gemini adapter. To add a provider, write one file like it and register it in `adapters.ts` |
| `src/lib/ai/canvas-tools.ts` | The tool registry. Tools run against a small `CanvasPort` interface, shared by Copilot and the MCP server |
| `src/lib/ai/layout.ts` | Mind map, flow, row and grid layouts. The model picks a layout; code picks coordinates |
| `src/lib/canvas/router.ts` | Routes arrows around items. Used for every arrow, not just Copilot's |
| `src/lib/copilot/queue.ts` | The shared chat and its queue. Runs on the sync server, the only writer |
| `src/lib/copilot/agent.ts` | The agent loop: one prompt, start to finish |
| `src/store/copilot-store.ts` | The browser's side: sends prompts, takes pictures, undoes |
| `src/lib/ai/memory.ts` | Decides what to keep, stores it with mem0 in the app's MongoDB. Costs one extra Gemini request per reply |
| `src/lib/mcp/` | MCP server. Each call joins the workspace through the sync server |

---

## 🚀 Quick start

### 1. Prerequisites
- **Node 20.9+** and **npm**
- A **MongoDB** connection string (local or [Atlas](https://www.mongodb.com/atlas))
- (Optional) A free **[Gemini API key](https://aistudio.google.com/apikey)** for Copilot. On the free tier, Google may use prompts to improve its products
- (Optional) **Google / GitHub OAuth credentials** for social login

### 2. Install

```bash
git clone https://github.com/aryanul/Nori.git
cd Nori
npm install
```

### 3. Configure environment

Copy the template and fill in your secrets:

```bash
cp .env.example .env.local
```

The variables that matter in `.env.local`:

```ini
# MongoDB
MONGODB_URI=mongodb+srv://<user>:<pass>@<cluster>/?appName=Nori

# Realtime
HOCUSPOCUS_PORT=1234
NEXT_PUBLIC_HOCUSPOCUS_URL=ws://localhost:1234

# Auth (generate with: npx auth secret)
AUTH_SECRET=<32+ random bytes>

# Copilot — free key from https://aistudio.google.com/apikey
GEMINI_API_KEY=

# Optional — Google OAuth
AUTH_GOOGLE_ID=
AUTH_GOOGLE_SECRET=

# Optional — GitHub OAuth
AUTH_GITHUB_ID=
AUTH_GITHUB_SECRET=
```

### 4. Run both servers

You need **two processes** running in parallel — the Next.js app and the Hocuspocus realtime server.

```bash
# Terminal 1 — Next.js
npm run dev

# Terminal 2 — Hocuspocus
npm run hocuspocus
```

Open [http://localhost:3000](http://localhost:3000) and sign in.

> **Heads-up:** if you change a Mongoose schema, restart **both** servers — hot-reload caches the old model and silently drops new fields.

---

## 🌍 Deploy

| Service | Used for | Notes |
|---|---|---|
| **Vercel** | Next.js app | Standard Next.js deploy. Set all `AUTH_*` + `MONGODB_URI` + `NEXT_PUBLIC_HOCUSPOCUS_URL` + `GEMINI_API_KEY` env vars. |
| **Render** | Hocuspocus server | Docker web service, set up in `render.yaml`. Use the `wss://` URL from Render as `NEXT_PUBLIC_HOCUSPOCUS_URL`. Needs `MONGODB_URI`, `AUTH_SECRET` and `GEMINI_API_KEY`: Copilot runs here. Redeploy it together with the app. |
| **MongoDB Atlas** | Database | Allow Vercel + Render egress IPs (or `0.0.0.0/0` for the free tier). |

On free-tier Render the Hocuspocus container sleeps when idle, so the first connection after a quiet period takes up to ~30s while the server wakes. Nori shows an overlay until it's ready:

<div align="center">
<img src="docs/images/sync-overlay.png" alt="The overlay shown while the sync server wakes up" width="720" />
<br/>
<sub><i>The canvas stays blocked until the connection is up, so no edit gets lost.</i></sub>
</div>

For Google OAuth, add to **Authorized redirect URIs** in Google Cloud Console:
```
https://<your-vercel-domain>/api/auth/callback/google
```
and set `AUTH_TRUST_HOST=true` on Vercel.

---

## 🛠️ Utility scripts

```bash
npx tsx scripts/wipe-db.ts    # drop every collection in the nori database
                              # (requires typing "wipe nori" to confirm)
```

---

## 📁 Project layout

```
nori/
├── server/hocuspocus.ts     # Sync server: live edits, saving, Copilot (separate process)
├── src/
│   ├── app/                 # Pages and API routes (auth, MCP, memory)
│   ├── components/
│   │   ├── canvas/          # The canvas, its items, arrows and tools
│   │   ├── copilot/         # Chat panel, generate tool, memory window
│   │   ├── workspace/       # Shell, hotkeys, sharing, settings
│   │   └── ui/              # Toolbar, presence bar, dialogs
│   ├── hooks/               # Realtime connection, theme, typing effect
│   ├── lib/
│   │   ├── ai/              # Model adapters, canvas tools, layouts, memory
│   │   ├── canvas/          # Arrow routing
│   │   ├── copilot/         # Shared queue and agent loop
│   │   ├── mcp/             # MCP server
│   │   ├── models/          # Mongoose schemas
│   │   └── realtime/        # Yjs provider, identity, tokens
│   └── store/               # Canvas and Copilot state (Zustand)
├── docs/images/             # README pictures
└── scripts/wipe-db.ts
```

---

## 🤝 Contributing

PRs welcome. A couple of conventions baked into the codebase that are worth knowing before you start:

- **Modals & popovers must portal to `document.body`** — `WorkspaceShell` has a `pointer-events-none` overlay that swallows clicks inside it.
- **The world-transform wrapper is `pointer-events-none`** — children opt back in with `pointer-events-auto`.
- **Mongoose schema changes need a full dev + hocuspocus restart** — hot-reload caches the old model.
- **Tests, lint, typecheck** before pushing — `npm test`, `npx tsc --noEmit` and `npm run lint`.

---

## 📄 License

[MIT](LICENSE)

---

<div align="center">

Built with care.

<sub><i>Pan. Drop. Connect. Think out loud — together.</i></sub>

</div>
