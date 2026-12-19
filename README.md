<div align="center">

# Sahan Xamuul

**Enterprise Freight Load Tracker, Fleet Dispatch & Logistics Operations Platform (PWA)**  
Built for Somalia and Horn of Africa trade corridors.

![React](https://img.shields.io/badge/React-19-0F4C81?style=flat-square&logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-Node.js-1E293B?style=flat-square&logo=express&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Offline_Ready-0D9488?style=flat-square)

Built by **[Eng. Mohamed Alhady](https://mohamedalhady.com)**

</div>

---

## Overview

**Sahan Xamuul** is a full-stack logistics command platform designed to manage freight operations, fleet dispatch, warehouse inventory, electronic proof of delivery (ePOD), and customer shipment tracking across Somali and Horn of Africa trade corridors.

It combines an offline-capable React PWA frontend with a unified Express API backend, featuring role-based access control (RBAC), first-run administrator bootstrap security, automated backup snapshots, and multi-language localization.

---

## Core Capabilities

| Module | Highlights |
| --- | --- |
| **Live Fleet Map & Dispatch** | Interactive corridor & hub monitoring across major ports, cities, and border crossings (`Muqdisho`, `Berbera`, `Hargeysa`, `Boosaaso`, `Garoowe`, `Gaalkacyo`, `Baydhabo`, `Kismaayo`, `Tog Wajaale`), with Google Maps integration and built-in interactive fallback canvas. |
| **Public Tracking Portal** | Customer-accessible shipment status portal (`?track=SOM-YYYY-XXXX`) displaying route milestones, cargo weight, vehicle assignment, and ePOD confirmation without requiring login. |
| **Customers & Load Requests** | Client directory, corporate verification workflow, freight quote estimation, and one-click conversion from load requests into active dispatches. |
| **Fleet & Vehicles** | Vehicle registry (`20T`, `40ft Container`, `Refrigerated`, `10T`, `Fuel Tanker`), driver assignments, active capacity utilization, and live telemetry updates. |
| **Driver ePOD (Offline-First)** | Digital signature & recipient capture with GPS coordinates and SHA-256 verification hashes. Queues submissions offline via IndexedDB/local storage and auto-syncs on reconnect. |
| **Warehouse Inventory & WMS** | Hub-level cargo stock management, inbound/outbound movement ledger, and HMAC-SHA256 verified inbound webhook ingestion. |
| **Analytics & Branded Exports** | On-time delivery rate, transit duration, tonnage, and carrier scorecard reporting with branded **PDF** (`jsPDF`) and **CSV** exports. |
| **RBAC & System Governance** | Granular page/tab permissions, custom role presets, live Super Admin role preview switcher, immutable audit trail, and system action history. |
| **Disaster Recovery & Backups** | Manual and automated daily JSON backup snapshots with SHA-256 integrity checks and optional AES-256-GCM encryption at rest. |
| **Localization & Personalization** | Supports **15 languages** (including Somali, English, and Arabic RTL) plus Light, Dark, System themes, and custom workspace accent palettes. |

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Motion, `jsPDF`, `@vis.gl/react-google-maps`, `vite-plugin-pwa`
- **Backend:** Node.js, Express (`tsx`), JSON datastore (`.data/logistics-db.json`), WebAuthn / Passkey support, optional Firebase Admin SDK (`server/firestoreAdmin.ts`)
- **Deployment:** Standard Node.js (`npm start`) or Vercel Serverless (`api/index.ts` + `vercel.json`)

---

## Project Structure

```text
├── api/
│   └── index.ts                 # Vercel serverless handler wrapping Express app
├── public/                      # PWA manifest icons, favicons, and static media
├── server/
│   ├── firestoreAdmin.ts        # Optional Firebase Admin SDK integration
│   ├── security.ts              # Password hashing, session tokens, encryption & RBAC helpers
│   └── store.ts                 # Persistent datastore loader, defaults & backup engine
├── src/
│   ├── components/              # Modular pages, modals, map workspace, ePOD & admin UI
│   ├── context/                 # Locale context provider
│   ├── hooks/                   # PWA install & online status hooks
│   ├── lib/                     # API client, RBAC checks, i18n, offline queue, PDF/CSV exports
│   ├── types/                   # Shared TypeScript domain interfaces
│   ├── App.tsx                  # Root application shell & workspace orchestration
│   ├── firebase.ts              # Firebase client initialization
│   └── main.tsx                 # React entry point
├── .env.example                 # Environment variable template
├── firestore.rules              # Hardened Firestore security rules
├── firestore.rules.test.ts      # Adversarial security rules test cases
├── server.ts                    # Express API server & Vite dev/static middleware
├── vercel.json                  # Vercel build & API rewrite rules
└── vite.config.ts               # Vite, Tailwind CSS & Workbox PWA configuration
```

---

## Getting Started

### Prerequisites

- **Node.js** `20.x` or later
- **npm** (or **Bun**)

### 1. Clone & Install

```bash
git clone <your-repository-url>
cd sahan-xamuul
npm install
```

### 2. Configure Environment

Create a local `.env` file from the provided template:

```bash
cp .env.example .env
```

All configuration variables are optional for local development; configure them as needed for production:

| Variable | Description |
| --- | --- |
| `SESSION_SECRET` | Cryptographic secret (`16+` chars) for signing auth tokens across stateless instances |
| `ADMIN_PASSCODE` | Optional environment override passcode for the Super Admin account |
| `DATA_ENCRYPTION_KEY` | Optional 32-byte hex or UTF-8 key enabling AES-256-GCM encrypted backup snapshots |
| `INVENTORY_WEBHOOK_SECRET` | Optional HMAC-SHA256 shared secret for inbound WMS webhook verification |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional Google Maps JavaScript API key (renders an interactive fallback map if omitted) |
| `VITE_GOOGLE_MAPS_MAP_ID` | Optional Google Cloud Map ID for custom vector map styling |
| `GEMINI_API_KEY` | Optional server-side Gemini API key |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Optional single-line Firebase Admin service account JSON for server-side Firestore sync |

### 3. Run in Development

```bash
npm run dev
```

Starts the Express API server with Vite middleware on **`http://localhost:3000`**.

On first launch, you will be prompted to set up the initial **Super Admin** password directly on the login screen before accessing the workspace.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start development server (`tsx server.ts`) on port `3000` |
| `npm run lint` | Run strict TypeScript type-checking (`tsc --noEmit`) |
| `npm run build` | Build production frontend & PWA service worker into `dist/` |
| `npm start` | Start production Express server serving the compiled `dist/` bundle |
| `npm run clean` | Remove build artifacts (`dist`, `server.js`) |

---

## Security & Deployment Notes

- **First-Run Bootstrap:** No default hardcoded admin password is shipped; the first administrator claims the workspace via `/api/auth/bootstrap-admin` (or `ADMIN_PASSCODE` if configured).
- **Secret Hygiene:** `.env*` files, local runtime data (`.data/`), service account JSON credentials, and build outputs are excluded via `.gitignore`.
- **Production Hosting:** Supports both stateful Node.js servers (`npm run build && npm start`) and Vercel deployments (`vercel.json`), where `SESSION_SECRET` should always be set.

---

## Author

Built & maintained by **Eng. Mohamed Alhady**  
Website: [mohamedalhady.com](https://mohamedalhady.com)

