# HTTP API & Sync Protocol

PersonalTrack serves both the PWA and the native Android client from a single Node.js HTTP server ([`server.js`](../server.js)).

## Authentication & Security

- **Password Storage:** Salted `scrypt` hashes (`lib/auth.js`).
- **Sessions:** HMAC-SHA256 signed tokens accepted via:
  - `HttpOnly; SameSite=Lax` cookie (Web PWA)
  - `X-Session-Token` or `Authorization: Bearer <token>` header (Android app & widgets)
- **CSRF Protection:** State-mutating `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin` / `Referer` against the host unless authenticated with explicit token headers from native clients.
- **Rate Limiting:** In-memory sliding-window limiter protects `/api/auth/login` and `/api/auth/setup`.

---

## Endpoints

### Public Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Health check returning `{ ok, mode, storage, timestamp }`. |
| `GET` | `/api/auth/status` | Workspace setup state (`configured`), current session (`authenticated`, `user`), and account hints (`accounts`). |
| `POST` | `/api/auth/setup` | One-time setup creating the two accounts (`me` and `her`). Returns `409` once configured. |
| `POST` | `/api/auth/login` | Sign in with `{ username, password }`. Sets session cookie and returns `{ ok, user, token }`. |
| `POST` | `/api/auth/logout` | Clears the active session cookie. |
| `GET` | `/api/app-update` | Public OTA release manifest (`versionCode`, `versionName`, `downloadUrl`, `sha256`, `releaseNotes`, `publishedAt`). |

### Authenticated Endpoints

All endpoints below require a valid session (`401` otherwise):

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/auth/update-account` | Update display name, username, or password for an account; advances state revision so stale client PUTs cannot revert renamed accounts. |
| `GET` | `/api/state/version` | Lightweight poll returning `{ ok, revision, updatedAt, unreadCount }` (used by background sync & 15–20s pollers). |
| `GET` | `/api/state` | Returns the full normalized v3 workspace state (`meta`, `settings`, `members`, `projects`, `workItems`, `wishlist`, `activity`). |
| `PUT` | `/api/state` | Persists client state with optimistic locking (`{ state, baseRevision }`). Concurrent edits are merged server-side via 3-way CRDT merge. |
| `GET` | `/api/notifications` | Returns unread partner activity events and pending/overdue items for the signed-in user. |
| `POST` | `/api/notifications/read` | Marks partner activity events as read for the signed-in user. |
| `POST` | `/api/cheer` | Sends a real-time Partner Cheer activity event (and optional ntfy push) to the other account. |
| `POST` | `/api/app-update/notify` | Pushes an in-app update notification event to the partner account. |
| `POST` | `/api/backup` | Triggers an immediate rolling server backup (capped at 14 snapshots). |

---

## Conflict-Free Sync & CRDT Merge Rules

Both [`public/store.js`](../public/store.js) and [`android/.../Models.kt`](../android/app/src/main/java/com/personaltrack/app/data/Models.kt) implement identical 3-way merge semantics:

1. **Optimistic Locking & Serialization:**
   - Local storage uses `KeyedMutex`; PostgreSQL acquires `pg_advisory_xact_lock` inside a transaction before reading and updating state.
   - If `baseRevision` is behind the server's current revision, the server merges incoming entities against the latest persisted state rather than overwriting.
2. **Per-Entity LWW + Deletion Tombstones:**
   - Habits, Projects, Work Items, and Wishlist Items merge by `id` using `updatedAt` timestamps.
   - Deletions record a millisecond tombstone (`meta.tombstones[id]`, retained for 30 days, capped at 500 entries) so offline devices cannot resurrect deleted items.
   - Undoing a deletion clears the tombstone and bumps `updatedAt` past the tombstone timestamp.
3. **Per-Day Habit Check Resolution:**
   - Each habit toggle writes a per-day entry into `habitLogMeta[dateKey][habitId] = { done, at }` (rolling 60-day window) so simultaneous check/uncheck actions across phone and laptop resolve deterministically by latest `at` timestamp.
4. **Recurring Tasks:**
   - Completing a work item with `recurrence` (`daily`, `weekly`, `monthly`) automatically spawns the next occurrence with accurate month-end / leap-year clamping.
