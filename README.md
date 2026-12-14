# FocusGuard — Real-Time Classroom Focus Monitor

A lightweight, real-time classroom focus and session monitoring web application built with **React, TypeScript, Tailwind CSS, Express, WebSockets, and SQLite** (with an included PostgreSQL/Supabase Realtime schema in `supabase/schema.sql`).

## Features

- **Zero student accounts:** Students join immediately using a 6-character uppercase code (e.g. `K7M-92P`) and their name, or via a direct Teacher-copied join link.
- **Pre-class Embed Compatibility Check (`/create`):** Automatic `https://` URL formatting, live preview `<iframe>`, header inspection for `X-Frame-Options` / `CSP frame-ancestors`, and a built-in interactive demo worksheet (`/demo-activity`).
- **High-Contrast Teacher Live Dashboard (`/teacher/[code]`):**
  - Oversized join code with Copy Code & Copy Student Join Link buttons
  - Server-synchronized countdown timer with **Start Timer**, **+5 Minutes**, and **End Session Early**
  - Real-time student roster with status badges (**Active**, **Away** with live ticking seconds, **Flagged**, **Disconnected**)
  - Expandable per-student timestamped activity logs
  - Toggleable Web Audio alert chime + accessible top-layer toast alerts
  - One-click **CSV Report Export**
- **Student Monitored Workspace (`/session/[code]`):**
  - Waiting room before teacher starts the timer
  - Compact 48px top monitoring bar maximizing space for the full-height embedded website
  - Low-false-positive focus detection:
    1. `visibilitychange` primary tracking
    2. Iframe-safe `window.blur` check (`document.activeElement?.tagName !== 'IFRAME'`)
    3. `fullscreenchange` enforcement when Require Fullscreen is enabled
    4. Configurable server-backed grace period (default 3 seconds)
    5. WebSocket heartbeat + `pagehide` beacon for accurate `Disconnected` detection
  - `sessionStorage` reconnection on page refresh (no duplicate roster entries)
  - Instant `<iframe>` DOM unmount & locked **Time's Up!** screen at `00:00` or when the teacher ends the session

## Quick Start

```bash
npm install
npm run dev
```

- Frontend (Vite): `http://localhost:5173`
- Real-time Backend (Express + WebSockets + SQLite): `http://localhost:3001`

### Production Build & Single-Port Server

```bash
npm run build
npm start
```

Serves both the built React app and WebSocket/REST backend from `http://localhost:3001`.
