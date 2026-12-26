<div align="center">

<img src="nori-logo.png" alt="Nori" width="160" />

# Nori

**An infinite, real-time spatial workspace for thinking together.**

Drop cards, sketch ideas, group them in frames, connect them with lines, comment in threads — all on a glassmorphic infinite canvas, synced live across every collaborator.

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js&logoColor=white)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![MongoDB](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/atlas)
[![Yjs](https://img.shields.io/badge/Yjs-CRDT-7C3AED)](https://yjs.dev)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

<br/>

<img src="template-brainstorm.png" alt="Nori workspace" width="820" />

</div>

---

## What is Nori?

Nori is a **collaborative spatial workspace** — think the open-canvas energy of Figma's FigJam or Miro, but stripped down to a fast, opinionated core and rebuilt around a real-time CRDT so every move, edit, and cursor is shared instantly.

You start with an infinite dark canvas. Drop a card, paste an image, jot a sticky, sketch with the pen tool, group things in a dashed frame, draw an arrow between two nodes. Share the URL — your collaborators land on the same canvas with their own cursor, their own colour, and their own undo history.

It's built to **stay out of your way**. No sidebars full of tools you'll never use, no modal dialogs for everyday actions. Just the canvas, a floating tool palette, and keyboard shortcuts for everything.

<br/>

<div align="center">
<img src="empty-canvas.png" alt="Empty workspace" width="820" />
<br/>
<sub><i>An empty workspace — just the canvas, a header, and a floating tool palette. Double-click anywhere to start.</i></sub>
</div>

<br/>

<div align="center">
<img src="frame-connected.png" alt="Frame with connected nodes" width="720" />
<br/>
<sub><i>A frame grouping ideas, with arrows showing the flow between them.</i></sub>
</div>

---

## ✨ Features

### 🎨 Canvas primitives

| | |
|---|---|
| **Cards** | Title + body. Your everyday note. |
| **Stickies** | Coloured short notes — yellow, pink, blue, green, amber. |
| **Frames** | Translucent dashed regions that group nodes. Drag the frame, everything inside moves with it. |
| **Images** | Drop a file, paste from clipboard, or upload. |
| **Links** | Paste a URL, get an Open Graph preview automatically. |
| **Drawings** | Freehand pen tool — smoothed strokes captured as nodes. |
| **Connections** | Drag from the hover-dot on one card's edge to another to draw a curved arrow. |
| **Threads** | Comment any node. Resolve when done. Threaded conversations attached to canvas content. |

### 🤖 Copilot
- **Generate anywhere** (`G`) — click a spot or drag a region, describe what you want, and get a mind map, flowchart, kanban board or sketch built from real, editable nodes.
- **Chat with a selection** (`Cmd/Ctrl+J`) — select any items and ask about them. Copilot gets their text, arrows and layout plus a picture of how they look.
- **Works the canvas itself** — it can create, edit, connect, rearrange, delete and look at the result, live for every collaborator.
- **One shared chat** — everyone on a canvas sees the same conversation stream in, with names. Prompts queue and run one at a time, and finish even if you close the tab.
- **Keeps work apart** — Copilot knows who made what. "Tidy up the flowchart" means yours; a teammate's items change only if you ask for them. A label on the canvas shows where it's working and for whom.
- **Memory** — Copilot remembers goals, decisions and preferences per canvas ([mem0](https://github.com/mem0ai/mem0)), replaces them when they change, and keeps a summary of what's on the canvas. The **Memory** button lists them, with edit, delete and a history of changes.
- **Handles free-tier limits** — when Gemini's per-minute limit is hit, it waits and carries on.
- **One-click undo** per request, without touching anyone else's edits. Viewers can chat but Copilot can't edit for them.

### 🔌 Connect AI agents (MCP)
- **Settings → Connect AI agents** creates a personal access token and gives paste-ready setup for Claude Code, Cursor, curl, TypeScript and Python.
- Agents use the same canvas tools as Copilot at `/api/mcp`, with your permissions, and their edits appear live.

### 🌐 Real-time collaboration
- **Live cursors** with per-user colours and names — see exactly where your collaborators are looking.
- **Conflict-free edits** via Yjs CRDTs over a Hocuspocus WebSocket — two people editing the same card never collide.
- **Per-user undo / redo** — `Cmd/Ctrl+Z` reverses *your* edits, not someone else's.
- **Presence pills** in the top bar showing who's currently in the workspace.
- **Share links** with two scopes — *edit invite* and *view-only* — each backed by a regenerable token.

### 🧭 Get around faster
- **Infinite canvas** — pan with drag, zoom with scroll, pinch-to-zoom on touch devices, two-finger pan.
- **Command palette** (`Cmd/Ctrl+K`) — fuzzy-search every action.
- **Keyboard shortcuts** for every tool (V/C/S/F/I/L/D) and operation (press `?` for the full list).
- **Zen mode** (`Z`) — hide everything but the canvas.
- **Box-select** with shift-drag, multi-select with shift-click.
- **Templates** — start blank, or seed with a *Brainstorm* / *Roadmap* layout.

### 📋 Workspace lifecycle
- **Workspaces** — create, rename, share, delete. Stored in MongoDB Atlas.
- **Activity feed** — per-workspace timeline of "X created a card", "Y edited Z", "A commented on B" for async catch-up.
- **Export** — capture the canvas as a PNG via the right-click menu.
- **Read-only mode** — viewers see a faint amber top strip, suppressed hover affordances, and a `View only` badge.
- **Per-workspace onboarding** — a contextual tutorial on first visit, with template-aware tips for brainstorm and roadmap.

### 📱 Touch & mobile
- Pinch-to-zoom and two-finger pan via multi-pointer tracking.
- Tap targets bumped to ≥44px on coarse pointers.
- Tool palette collapses to icon-only on narrow viewports.

---

## 🧩 Primitives

The vocabulary you'll work with on the canvas.

<table>
<tr>
<td width="50%" align="center">
<img src="card-closeup.png" alt="Card close-up" />
<br/>
<sub><b>Card</b> — soft glass border with a glowing logo image. Title + body + anything you paste in.</sub>
</td>
<td width="50%" align="center">
<img src="frame-card-content.png" alt="Cards inside a frame" />
<br/>
<sub><b>Cards in a frame</b> — typed content stays clean against the dotted background.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="frame-with-cards.png" alt="Frame grouping cards" />
<br/>
<sub><b>Frame</b> — a dashed region groups its children; drag it and everything moves together.</sub>
</td>
<td width="50%" align="center">
<img src="empty-frame.png" alt="Empty frame" />
<br/>
<sub><b>Empty frame</b> — a region waiting to be filled.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="node-selected.png" alt="Selected node" />
<br/>
<sub><b>Selection</b> — selected nodes get a cyan halo and handles.</sub>
</td>
<td width="50%" align="center">
<img src="frame-with-logo.png" alt="Frame containing an image" />
<br/>
<sub><b>Images</b> — paste a screenshot or drop a file; it lands as a node like anything else.</sub>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<img src="hero-card-logo.png" alt="Card with branded image" width="380" />
<br/>
<sub><b>Mixing primitives</b> — image nodes and cards live side by side, all on the same canvas.</sub>
</td>
</tr>
</table>

---

## 🖼️ A closer look

<table>
<tr>
<td width="50%" align="center">
<img src="home.png" alt="Workspace dashboard" />
<br/>
<sub><b>Dashboard</b> — pick a template, jump into a recent workspace, or start blank.</sub>
</td>
<td width="50%" align="center">
<img src="login-screen.png" alt="Sign in" />
<br/>
<sub><b>Sign in</b> — email/password, Google, or GitHub (coming).</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="template-roadmap.png" alt="Project roadmap template" />
<br/>
<sub><b>Roadmap template</b> — Backlog · In progress · Shipped, ready to fill in.</sub>
</td>
<td width="50%" align="center">
<img src="template-tip-frame.png" alt="Template tip — frames" />
<br/>
<sub><b>Contextual tips</b> — template-aware nudges on first visit.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="template-tip-connect.png" alt="Template tip — connect" />
<br/>
<sub><b>Onboarding flow</b> — successive tips teach connections, frames, and stickies in context.</sub>
</td>
<td width="50%" align="center">
<img src="share-modal.png" alt="Share modal" />
<br/>
<sub><b>Share</b> — edit-invite or view-only links, each with a regenerable token.</sub>
</td>
</tr>
<tr>
<td width="50%" align="center">
<img src="activity-feed.png" alt="Activity feed" />
<br/>
<sub><b>Activity feed</b> — async catch-up on what changed and who did it.</sub>
</td>
<td width="50%" align="center">
<img src="context-menu-export.png" alt="Right-click menu" />
<br/>
<sub><b>Right-click menu</b> — comment, export selection as PNG, delete.</sub>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<img src="light-mode.png" alt="Light theme" width="640" />
<br/>
<sub><b>Light theme</b> — the same canvas, in daylight.</sub>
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

```
┌────────────────────┐    HTTPS / Server Actions    ┌──────────────────┐
│  Next.js 16 (App)  │ ──────────────────────────▶  │  MongoDB Atlas   │
│  React 19 + Zustand│ ◀──────────────────────────  │  (auth, snapshots)
└────────┬───────────┘                              └────────┬─────────┘
         │                                                   ▲
         │ Yjs updates                                       │ debounced
         │ over WSS                                          │ persistence
         ▼                                                   │
┌────────────────────┐                              ┌────────┴─────────┐
│   Hocuspocus       │ ─────────────────────────▶   │  Node/Conn/Thread│
│   sync server      │                              │  Activity models │
└────────────────────┘                              └──────────────────┘
```

| Layer | Tech |
|---|---|
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript 5, Tailwind v4, Framer Motion |
| **State** | Zustand store, Yjs for shared state, custom realtime hook bridging the two |
| **Realtime** | Hocuspocus server + provider over WebSocket, awareness for cursors |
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
| `src/lib/copilot/queue.ts` | The shared chat and its queue. Runs on the sync server, the only writer |
| `src/lib/copilot/agent.ts` | The agent loop: one prompt, start to finish |
| `src/store/copilot-store.ts` | The browser's side: sends prompts, takes pictures, undoes |
| `src/lib/ai/memory.ts` | Decides what to keep, stores it with mem0 in the app's MongoDB. Costs one extra Gemini request per reply |
| `src/lib/mcp/` | MCP server. Each call joins the workspace through the sync server |

---

## 🚀 Quick start

### 1. Prerequisites
- **Node 20+** and **npm**
- A **MongoDB** connection string (local or [Atlas](https://www.mongodb.com/atlas))
- (Optional) **Google / GitHub OAuth credentials** for social login

### 2. Install

```bash
git clone https://github.com/<your-org>/nori.git
cd nori
npm install
```

### 3. Configure environment

Copy the template and fill in your secrets:

```bash
cp .env.example .env.local  # or just edit the existing .env.local
```

Required vars in `.env.local`:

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
| **Render** | Hocuspocus server | Web Service running `npm run hocuspocus`. Use the `wss://` URL from Render as `NEXT_PUBLIC_HOCUSPOCUS_URL`. Needs `MONGODB_URI`, `AUTH_SECRET` and `GEMINI_API_KEY`: Copilot runs here. Redeploy it together with the app. |
| **MongoDB Atlas** | Database | Allow Vercel + Render egress IPs (or `0.0.0.0/0` for the free tier). |

On free-tier Render the Hocuspocus container sleeps when idle, so the first connection after a quiet period takes up to ~30s while the server wakes. Nori covers this with a polite overlay rather than a dead canvas:

<div align="center">
<img src="sync-overlay.png" alt="Sync overlay during cold start" width="720" />
<br/>
<sub><i>Cold-start overlay — elapsed timer included, edits queue until the socket is up.</i></sub>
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
├── server/
│   └── hocuspocus.ts        # WebSocket realtime server (separate process)
├── src/
│   ├── app/                 # Next.js App Router pages + API routes
│   ├── components/
│   │   ├── canvas/          # InfiniteCanvas, NodeCard, ToolPalette, …
│   │   ├── workspace/       # Shell, hotkeys, tutorial, share modal
│   │   └── ui/              # Toolbar, presence bar, toasts
│   ├── hooks/               # use-realtime, use-workspace-hotkeys, …
│   ├── lib/
│   │   ├── actions/         # Server actions (workspace CRUD)
│   │   ├── models/          # Mongoose schemas
│   │   ├── realtime/        # Yjs provider, identity, JWT tokens
│   │   └── templates.ts     # Blank / Brainstorm / Roadmap seeds
│   ├── store/
│   │   └── canvas-store.ts  # Zustand store — single source of truth
│   └── types/
│       └── canvas.ts        # Shared canvas types
└── scripts/
    └── wipe-db.ts
```

---

## 🤝 Contributing

PRs welcome. A couple of conventions baked into the codebase that are worth knowing before you start:

- **Modals & popovers must portal to `document.body`** — `WorkspaceShell` has a `pointer-events-none` overlay that swallows clicks inside it.
- **The world-transform wrapper is `pointer-events-none`** — children opt back in with `pointer-events-auto`.
- **Mongoose schema changes need a full dev + hocuspocus restart** — hot-reload caches the old model.
- **Tests, lint, typecheck** before pushing — `npm test`, `npx tsc --noEmit` and `npm run lint`.

---

<div align="center">

Built with care.

<sub><i>Pan. Drop. Connect. Think out loud — together.</i></sub>

</div>
