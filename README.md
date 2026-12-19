# Sahan Xamuul

Enterprise freight load tracker, fleet dispatch, and logistics operations platform (PWA) built for Somalia and Horn of Africa trade corridors.

## Key Features

- **Live Map & Shipment Dispatch**: Interactive corridor monitoring across major hubs (Muqdisho, Berbera, Boosaaso, Hargeysa, Kismaayo, Garoowe, Jigjiga, Gaalkacyo, Baydhabo, and Djibouti) with status transitions and live tracking codes (`SOM-YYYY-XXXX`).
- **Public Shipment Tracking Portal**: Customer-facing shipment lookup via `?track=CODE` with real-time progress and verification details.
- **Customers & Load Requests**: Company onboarding, load request workflows, freight quotes, and direct dispatch conversion.
- **Fleet & Driver ePOD (Offline-First)**: Truck/driver assignments, digital signature & proof-of-delivery capture, and automatic background sync when returning online.
- **Warehouse Inventory & WMS Webhooks**: Multi-hub cargo stock levels, movement ledger, and HMAC-SHA256 verified inbound webhook support.
- **Analytics & Branded Exports**: Corridor KPIs, carrier scorecards, and PDF/CSV reporting.
- **RBAC, Audit Trail & Backups**: Granular role presets, Super Admin role preview, immutable audit logs, and SHA-256 / optional AES-256-GCM encrypted JSON backup snapshots.
- **Multi-Language & Theme Support**: Localized interface (including English, Somali, and Arabic RTL) with Light, Dark, System modes, and custom accent palettes.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons, Motion, jsPDF, Vite PWA
- **Backend**: Node.js, Express, `tsx`, local JSON store (`.data/logistics-db.json`) with optional Firestore backup integration

## Getting Started

### 1. Prerequisites

- Node.js 20+ and npm (or Bun)

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and fill in only the variables needed for your deployment:

```bash
cp .env.example .env
```

Key optional variables:

| Variable | Purpose |
| --- | --- |
| `SESSION_SECRET` | Session signing secret for production / serverless deployments |
| `ADMIN_PASSCODE` | Optional environment override passcode for Super Admin sign-in |
| `DATA_ENCRYPTION_KEY` | Optional 32-byte hex/UTF-8 key for AES-256-GCM encrypted backup snapshots |
| `INVENTORY_WEBHOOK_SECRET` | Optional HMAC-SHA256 secret for inbound WMS webhook verification |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional Google Maps JavaScript API key (interactive map fallback renders when unset) |
| `GEMINI_API_KEY` | Optional server-side Gemini API key |

> **Security Note**: Never commit `.env`, `.data/`, or service account JSON files to version control. They are excluded via `.gitignore`.

### 4. Run Locally

```bash
npm run dev
```

The server and Vite dev middleware run on `http://localhost:3000`.

### 5. Build & Type-Check

```bash
npm run lint
npm run build
npm start
```
