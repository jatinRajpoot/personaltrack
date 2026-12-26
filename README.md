<p align="center">
  <img src="assets/icon.svg" width="64" height="64" alt="PersonalTrack logo" />
</p>

<h1 align="center">PersonalTrack</h1>

<p align="center">
  A calm, fast, two-person <strong>Life OS</strong> for daily habits, shared work &amp; projects, and wishlists — built as a synchronized <strong>PWA</strong> and a lean (~520 KB) native <strong>Kotlin Android app</strong> with home-screen widgets and 1-tap OTA updates.
</p>

<p align="center">
  <a href="https://github.com/jatinRajpoot/personaltrack/actions/workflows/ci-cd.yml">
    <img src="https://github.com/jatinRajpoot/personaltrack/actions/workflows/ci-cd.yml/badge.svg" alt="CI/CD" />
  </a>
  <img src="https://img.shields.io/badge/Android_APK-v3.0.1-2563EB" alt="Android v3.0.1" />
  <img src="https://img.shields.io/badge/Node.js-%E2%89%A518-16A34A" alt="Node.js >= 18" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-111318" alt="License: MIT" />
  </a>
</p>

---

## Highlights

- **3 Focused Spaces**
  - **Habits:** Interactive 7-day calendar strip, progress ring, time-of-day grouped inset cards (`Morning` / `Anytime` / `Evening`), streak tracking, 7-day momentum dots, and 1-tap **Partner Cheer**.
  - **Work:** Color-coded project rail, 4-cell KPI summary (`Pending`, `In Progress`, `From Partner`, `Done`), two-way partner task delegation, due-date alerts, recurring tasks (`Daily` / `Weekly` / `Monthly`), and instant search.
  - **Wishlist:** Shared & personal wishlist (`All` / `Both` / `Mine` / `Partner`), live `Wanted total`, categories, external product links, and 1-tap `Mark bought`.
- **Porcelain Light & Linear Graphite UI (`v3.0.1`)**
  - Calm porcelain daylight palette (`#F4F5F7` / `#FFFFFF`) and neutral graphite OLED dark mode (`#0B0C0E` / `#14161A`), adaptive per-partner accents, frosted Liquid Glass floating bottom dock, and rounded bottom sheets.
- **Native Kotlin Android App (`~523 KB` Release APK)**
  - Zero heavy frameworks — pure Android Views + OkHttp + Coroutines for instant cold launch on low-RAM devices.
  - **Two Home-Screen Widgets:** `Today` overview widget and `Daily Tasks` widget with 1-tap `All / Jatin / Bharti` scope cycling and 1-tap task check-off.
  - **In-App OTA Updates:** Tap **Settings → Check Update** to download, SHA-256 verify, and install the latest APK directly from your server, plus **Share APK** and **Push Update Alert to Partner**.
- **Conflict-Free Offline Sync**
  - Client-side offline queue + 3-way CRDT state merge (`store.js` & `Models.kt`) with per-day habit toggle timestamps, 30-day deletion tombstones, and optimistic `baseRevision` locking.
- **Flexible Storage Backends**
  - Local atomic JSON files (`data/`), PostgreSQL (`DATABASE_URL` with `pg_advisory_xact_lock`), or Google Cloud Storage (`GCS_BUCKET`), with rolling backups.

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    A["Android App (Kotlin)<br/>Widgets · Reminders · OTA"]
    W["Web PWA<br/>Service Worker · Offline Cache"]
  end

  subgraph Server["Node.js Server (server.js)"]
    AUTH["Auth & Security<br/>scrypt · HMAC · CSRF · Rate Limit"]
    SYNC["Sync Engine<br/>3-Way CRDT Merge · Revisions"]
    OTA["OTA Distributor<br/>/api/app-update · /updates/*.apk"]
  end

  subgraph Storage
    PG["PostgreSQL (Cloud Run)"]
    GCS["GCS Bucket (Optional)"]
    FS["Local JSON (Dev)"]
  end

  A <-->|HTTPS + X-Session-Token| AUTH
  W <-->|HTTPS + HttpOnly Cookie| AUTH
  AUTH --> SYNC
  A -->|Check Update + SHA-256| OTA
  SYNC --> PG
  SYNC --> GCS
  SYNC --> FS
```

---

## Quick Start (Local)

### Prerequisites
- **Node.js `>= 18`** (CI runs Node 22)
- *(Optional, for Android builds)* **JDK 17** and **Android SDK Platform 34**

### Run Locally

```bash
git clone https://github.com/jatinRajpoot/personaltrack.git
cd personaltrack
npm ci
npm start
```

Open `http://127.0.0.1:4321` and complete the one-time two-account setup screen.

### Useful Commands

| Command | Description |
|---|---|
| `npm start` | Start the server on `http://127.0.0.1:4321` (local JSON storage in `data/`). |
| `npm run open` | Start the server and automatically open the browser. |
| `npm test` | Run all 27 automated tests (smoke, auth/API, concurrency, CRDT merge, service worker). |
| `enable-autostart.bat` | *(Windows)* Register silent background startup on login (`disable-autostart.bat` removes it). |

---

## Configuration

Copy `.env.example` to `.env` for local overrides or configure as Cloud Run environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | *(unset)* | PostgreSQL connection string (Neon, Supabase, Cloud SQL, etc.). Enables Postgres storage with advisory transaction locks. |
| `GCS_BUCKET` | *(unset)* | Private Google Cloud Storage bucket name (used when `DATABASE_URL` is not set). |
| `SESSION_SECRET` | *(auto-generated)* | Secret used to HMAC-sign session tokens. **Set a stable random hex string in production.** |
| `PORT` | `4321` (`8080` in Docker) | HTTP listen port. |
| `HOST` | `127.0.0.1` (`0.0.0.0` in Docker) | Bind interface. |
| `TRUST_PROXY` | `0` (`1` on Cloud Run) | Trust `X-Forwarded-*` headers when running behind a reverse proxy. |
| `APP_UPDATE_*` | *(reads `public/updates/latest.json`)* | Optional env overrides (`APP_UPDATE_VERSION_CODE`, `APP_UPDATE_VERSION_NAME`, `APP_UPDATE_URL`, `APP_UPDATE_SHA256`, `APP_UPDATE_NOTES`, `APP_UPDATE_MANDATORY`). |

---

## Deployment & CI/CD

### Deploy to Google Cloud Run

```bash
gcloud run deploy personaltrack \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --max-instances 1 \
  --memory 256Mi
```

### Automated GitHub Actions (`.github/workflows/ci-cd.yml`)

Every push to `main` runs three jobs:
1. **`test`** — Runs `npm ci`, full 27-test suite (`npm test`), and verifies `docker build`.
2. **`android`** — Builds the minified release APK (`./gradlew assembleRelease`), verifies size `< 1 MB`, and uploads `personaltrack-android-release-apk` as a workflow artifact.
3. **`deploy`** — Deploys to Google Cloud Run and verifies `/api/health` when repository secrets are configured:
   - `GCP_SA_KEY` — Service account JSON (`run.admin`, `cloudbuild.builds.editor`, `artifactregistry.writer`, `storage.admin`, `iam.serviceAccountUser`)
   - `GCP_PROJECT_ID` — Google Cloud project ID
   - `GCP_REGION` *(optional, defaults to `asia-south1`)*
   - `CLOUD_RUN_SERVICE` *(optional, defaults to `personaltrack`)*

---

## Project Structure

```text
personaltrack/
├── server.js                  # HTTP server, API routes, security, static & OTA serving
├── lib/
│   ├── auth.js                # scrypt password hashing, HMAC sessions, rate limiter
│   └── storage.js             # Local JSON, GCS, and PostgreSQL storage drivers + KeyedMutex
├── public/
│   ├── index.html             # PWA shell
│   ├── styles.css             # Porcelain Light & Linear Graphite CSS design system
│   ├── store.js               # Schema v3, CRDT 3-way merge, streaks, recurrence
│   ├── app.js                 # PWA UI, offline cache, sync poller, notifications
│   ├── sw.js                  # Service worker (network-first shell, offline fallback)
│   └── updates/
│       ├── latest.json        # OTA release manifest (versionCode, sha256, releaseNotes)
│       └── PersonalTrack-latest.apk
├── android/                   # Native Kotlin Android app + home-screen widgets
├── tests/                     # 27 automated tests (smoke, auth/API, concurrency, merge, sw)
├── docs/                      # Detailed API & Android/OTA documentation
└── .github/workflows/ci-cd.yml
```

---

## Further Documentation

- **[Android App, Widgets & OTA Release Guide](docs/ANDROID_AND_OTA.md)** — Building the APK, widget architecture, and publishing 1-tap phone updates.
- **[HTTP API & Sync Protocol](docs/API.md)** — Authentication, endpoints, CRDT merge semantics, and notification events.
- **[The 4-Pillar Life Operating System](LIFE_SYSTEM_GUIDE.md)** — The daily habit & workflow philosophy behind PersonalTrack.

## License

MIT — see [LICENSE](LICENSE).
