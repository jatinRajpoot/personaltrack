'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

function loadLocalEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadLocalEnvFile(path.join(__dirname, '.env'));

const store = require('./public/store.js');
const { createStorage } = require('./lib/storage.js');
const auth = require('./lib/auth.js');

const DEFAULT_PORT = Number(process.env.PORT) || 4321;
const BIND_HOST = process.env.HOST || (process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1');
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');

const STATE_OBJECT = 'personaltrack.json';
const AUTH_OBJECT = 'auth.json';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.apk': 'application/vnd.android.package-archive',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'same-origin',
};

const MAX_BODY_BYTES = 5 * 1024 * 1024;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        settled = true;
        chunks.length = 0;
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function resolveStaticFile(urlPath) {
  let cleanPath;
  try {
    cleanPath = decodeURIComponent(String(urlPath || '/').split('?')[0]);
  } catch {
    return null;
  }
  if (cleanPath.includes('\0')) return null;

  if (cleanPath.startsWith('/assets/')) {
    const rel = cleanPath.slice('/assets/'.length);
    const candidate = path.resolve(ASSETS_DIR, rel);
    if (candidate.startsWith(ASSETS_DIR + path.sep) || candidate === ASSETS_DIR) {
      return candidate;
    }
    return null;
  }

  const rel = cleanPath === '/' ? 'index.html' : cleanPath.replace(/^\/+/, '');
  const candidate = path.resolve(PUBLIC_DIR, rel);
  if (candidate.startsWith(PUBLIC_DIR + path.sep) || candidate === PUBLIC_DIR) {
    return candidate;
  }
  return null;
}

function readAppUpdateManifest() {
  let manifest = {};
  const manifestPath = path.join(PUBLIC_DIR, 'updates', 'latest.json');
  try {
    if (fs.existsSync(manifestPath)) {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (isPlainObject(parsed)) manifest = parsed;
    }
  } catch {
    manifest = {};
  }

  const envCode = Number(process.env.APP_UPDATE_VERSION_CODE || 0);
  const versionCode = Number.isFinite(envCode) && envCode > 0
    ? Math.floor(envCode)
    : (Number.isFinite(Number(manifest.versionCode)) ? Math.floor(Number(manifest.versionCode)) : 0);
  const versionName = String(process.env.APP_UPDATE_VERSION_NAME || manifest.versionName || '').trim().slice(0, 32);
  const downloadUrl = String(process.env.APP_UPDATE_URL || manifest.downloadUrl || '').trim().slice(0, 512);
  const releaseNotes = String(process.env.APP_UPDATE_NOTES || manifest.releaseNotes || '').trim().slice(0, 1000);
  const sha256 = String(process.env.APP_UPDATE_SHA256 || manifest.sha256 || '').trim().toLowerCase().slice(0, 64);
  const mandatory = String(process.env.APP_UPDATE_MANDATORY || '').toLowerCase() === 'true' || Boolean(manifest.mandatory);
  const publishedAt = String(manifest.publishedAt || '').trim();

  return {
    ok: true,
    available: versionCode > 0 && Boolean(downloadUrl),
    versionCode,
    versionName,
    downloadUrl,
    releaseNotes,
    sha256,
    mandatory,
    publishedAt,
  };
}

function isTrustedProxy() {
  return Boolean(process.env.K_SERVICE || process.env.TRUST_PROXY === '1');
}

function isSecureRequest(req) {
  if (isTrustedProxy()) {
    const proto = req.headers['x-forwarded-proto'];
    if (proto) {
      const raw = Array.isArray(proto) ? proto[0] : String(proto);
      return raw.split(',')[0].trim().toLowerCase() === 'https';
    }
  }
  return Boolean(req.socket && req.socket.encrypted);
}

function normalizeIp(rawIp) {
  let ip = String(rawIp || '').trim().toLowerCase();
  if (!ip) return '';
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  } else if (ip.startsWith('[')) {
    const closeIdx = ip.indexOf(']');
    if (closeIdx > 1) ip = ip.slice(1, closeIdx);
  }
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) ip = tail;
  }
  return ip;
}

function getClientIp(req) {
  if (isTrustedProxy()) {
    const fwd = req.headers['x-forwarded-for'];
    if (fwd) {
      const joined = Array.isArray(fwd) ? fwd.join(',') : String(fwd);
      const parts = joined.split(',').map((s) => normalizeIp(s)).filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1];
    }
  }
  return normalizeIp(req.socket && req.socket.remoteAddress) || 'unknown';
}

function isCrossOriginRequest(req) {
  const origin = req.headers && req.headers.origin;
  const hasBearerOrToken = Boolean(
    req.headers && (req.headers['x-session-token'] || /^Bearer\s+/i.test(String(req.headers.authorization || '')))
  );

  if (origin !== undefined && origin !== '') {
    const rawOrigin = Array.isArray(origin) ? origin[0] : String(origin);
    if (rawOrigin === 'null') return true;
    let originHost;
    try {
      originHost = new URL(rawOrigin).host.toLowerCase();
    } catch {
      return true;
    }
    const rawHost = isTrustedProxy() && req.headers['x-forwarded-host']
      ? String(Array.isArray(req.headers['x-forwarded-host']) ? req.headers['x-forwarded-host'][0] : req.headers['x-forwarded-host']).split(',')[0]
      : String(req.headers.host || '');
    const expectedHost = rawHost.trim().toLowerCase();
    if (!expectedHost || originHost !== expectedHost) return true;
  }

  const fetchSite = req.headers && req.headers['sec-fetch-site'];
  if (!hasBearerOrToken && String(fetchSite || '').toLowerCase() === 'cross-site') {
    return true;
  }
  return false;
}

function generateActivityEvents(prevState, nextState, actorId) {
  if (!prevState || !nextState) return [];
  const otherId = actorId === 'her' ? 'me' : 'her';
  const actorName = (nextState.members && nextState.members[actorId] && nextState.members[actorId].name) || (actorId === 'her' ? 'Partner' : 'Jatin');
  const now = new Date().toISOString();
  const events = [];

  const prevWorkMap = new Map((prevState.workItems || []).map((w) => [w.id, w]));
  for (const w of nextState.workItems || []) {
    const prev = prevWorkMap.get(w.id);
    if (!prev) {
      if (w.assignedTo === otherId && w.status !== 'done') {
        events.push(store.normalizeActivityItem({
          id: store.makeId('act'),
          type: 'task_assigned',
          actorId,
          targetId: otherId,
          entityId: w.id,
          title: `${actorName} assigned a task to you`,
          detail: w.title,
          createdAt: now,
          readBy: { [actorId]: true },
        }));
      }
    } else {
      if (prev.assignedTo !== w.assignedTo && w.assignedTo === otherId && w.status !== 'done') {
        events.push(store.normalizeActivityItem({
          id: store.makeId('act'),
          type: 'task_reassigned',
          actorId,
          targetId: otherId,
          entityId: w.id,
          title: `${actorName} handed off a task to you`,
          detail: w.title,
          createdAt: now,
          readBy: { [actorId]: true },
        }));
      }
      if (prev.status !== 'done' && w.status === 'done' && (w.assignedBy === otherId || w.assignedTo === otherId)) {
        events.push(store.normalizeActivityItem({
          id: store.makeId('act'),
          type: 'task_completed',
          actorId,
          targetId: otherId,
          entityId: w.id,
          title: `${actorName} completed a task`,
          detail: w.title,
          createdAt: now,
          readBy: { [actorId]: true },
        }));
      }
    }
  }

  const prevWishMap = new Map((prevState.wishlist || []).map((w) => [w.id, w]));
  for (const w of nextState.wishlist || []) {
    const prev = prevWishMap.get(w.id);
    if (!prev && (w.forWho === 'both' || w.forWho === otherId)) {
      events.push(store.normalizeActivityItem({
        id: store.makeId('act'),
        type: 'wish_added',
        actorId,
        targetId: otherId,
        entityId: w.id,
        title: `${actorName} added to wishlist`,
        detail: w.title,
        createdAt: now,
        readBy: { [actorId]: true },
      }));
    } else if (prev && prev.status !== 'bought' && w.status === 'bought' && (w.forWho === 'both' || w.forWho === otherId)) {
      events.push(store.normalizeActivityItem({
        id: store.makeId('act'),
        type: 'wish_bought',
        actorId,
        targetId: otherId,
        entityId: w.id,
        title: `${actorName} marked wishlist item bought`,
        detail: w.title,
        createdAt: now,
        readBy: { [actorId]: true },
      }));
    }
  }

  return events.filter(Boolean);
}

function sendNtfyAlerts(state, events) {
  const notif = state && state.settings && state.settings.notifications;
  if (!notif || !notif.enabled || !notif.partnerAlerts || !notif.ntfyTopic || !events.length) return;
  const topic = String(notif.ntfyTopic).replace(/[^a-zA-Z0-9._-]/g, '');
  if (!topic) return;

  for (const ev of events.slice(0, 3)) {
    const safeTitle = String(ev.title || 'PersonalTrack')
      .replace(/[\r\n]+/g, ' ')
      .replace(/[^\x20-\x7E]/g, '')
      .trim() || 'PersonalTrack';
    fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: {
        Title: safeTitle,
        Priority: ev.type === 'task_assigned' ? '4' : '3',
        Tags: ev.type.startsWith('task') ? 'briefcase' : 'gift',
      },
      body: ev.detail || ev.title,
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? { signal: AbortSignal.timeout(5000) }
        : {}),
    }).catch(() => {
      // Best-effort external push; never fail state save
    });
  }
}

function buildNotificationDigest(state, userId) {
  const uid = userId === 'her' ? 'her' : 'me';
  const tz = (state.settings && state.settings.timezone) || store.DEFAULT_TZ;
  const today = store.getDateKey(new Date(), tz);

  const habitStats = store.getTodayHabitStats(state, uid, today);
  const member = store.getMember(state, uid);
  const remainingHabits = (member.habits || [])
    .filter((h) => !store.isHabitDone(state, uid, h.id, today))
    .map((h) => ({ id: h.id, title: h.title, timeHint: h.timeHint, reminderTime: h.reminderTime || '' }));

  const overdueTasks = [];
  const dueTodayTasks = [];
  for (const w of state.workItems || []) {
    if (w.status === 'done' || w.assignedTo !== uid || !w.dueDate) continue;
    if (w.dueDate < today) overdueTasks.push({ id: w.id, title: w.title, dueDate: w.dueDate, priority: w.priority });
    else if (w.dueDate === today) dueTodayTasks.push({ id: w.id, title: w.title, dueDate: w.dueDate, priority: w.priority });
  }

  const recentActivity = (state.activity || [])
    .filter((ev) => ev && (ev.targetId === uid || ev.targetId === 'both') && ev.actorId !== uid)
    .slice(0, 20)
    .map((ev) => ({
      ...ev,
      unread: !(ev.readBy && ev.readBy[uid]),
    }));

  return {
    today,
    unreadCount: store.getUnreadActivityCount(state, uid),
    habitStats,
    remainingHabits,
    overdueTasks,
    dueTodayTasks,
    recentActivity,
  };
}

function createServer(options = {}) {
  const storage = options.storage || createStorage({
    dataDir: options.dataDir,
    databaseUrl: options.databaseUrl,
    gcsBucket: options.gcsBucket,
  });
  const loginLimiter = new auth.RateLimiter(15, 15 * 60 * 1000);

  let cachedAuth = null;
  let cachedAuthAt = 0;

  async function loadAuthRecord(forceFresh = false) {
    if (!forceFresh && cachedAuth && Date.now() - cachedAuthAt < 5000) return cachedAuth;
    let rec = await storage.readJson(AUTH_OBJECT);
    if (!rec) {
      const outcome = await storage.updateJson(AUTH_OBJECT, (existing) => {
        if (existing) return { data: existing, write: false };
        return { data: auth.createDefaultAuthRecord(), write: true };
      });
      rec = outcome.data;
    } else if (!rec.sessionSecret) {
      const outcome = await storage.updateJson(AUTH_OBJECT, (existing) => {
        const base = existing || auth.createDefaultAuthRecord();
        if (!base.sessionSecret) {
          base.sessionSecret = process.env.SESSION_SECRET || auth.createDefaultAuthRecord().sessionSecret;
          return { data: base, write: true };
        }
        return { data: base, write: false };
      });
      rec = outcome.data;
    }
    cachedAuth = rec;
    cachedAuthAt = Date.now();
    return rec;
  }

  async function getSessionUser(req) {
    const authRec = await loadAuthRecord();
    if (!authRec.configured) {
      return { authRec, session: null, allowed: false };
    }
    const token = auth.extractSessionToken(req);
    const session = auth.verifySession(token, authRec.sessionSecret);
    if (!session) {
      return { authRec, session: null, allowed: false };
    }
    const account = authRec.accounts[session.uid];
    if (!account) {
      return { authRec, session: null, allowed: false };
    }
    return {
      authRec,
      session: { id: account.id, name: account.name, username: account.username },
      allowed: true,
    };
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    const urlPath = (req.url || '/').split('?')[0];

    try {
      // CSRF / Origin protection for state-changing API routes
      if (urlPath.startsWith('/api/') && (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE')) {
        if (isCrossOriginRequest(req)) {
          return sendJson(res, 403, { ok: false, error: 'Cross-origin request blocked' });
        }
      }

      // Public health endpoint
      if (urlPath === '/api/health' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          mode: storage.mode === 'local' ? 'local' : 'cloud',
          storage: storage.mode,
          timestamp: new Date().toISOString(),
        });
      }

      // ---- AUTH ENDPOINTS ----
      if (urlPath === '/api/auth/status' && method === 'GET') {
        const { authRec, session, allowed } = await getSessionUser(req);
        return sendJson(res, 200, {
          ok: true,
          ...auth.sanitizeAuthPublic(authRec),
          authenticated: allowed,
          user: session,
          mode: storage.mode === 'local' ? 'local' : 'cloud',
        });
      }

      if (urlPath === '/api/auth/setup' && method === 'POST') {
        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid request body' });
        }
        if (!isPlainObject(body)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid request body' });
        }

        const meName = String((body.me && body.me.name) || '').trim();
        const meUser = auth.normalizeUsername(body.me && body.me.username);
        const mePass = String((body.me && body.me.password) || '');

        const herName = String((body.her && body.her.name) || '').trim();
        const herUser = auth.normalizeUsername(body.her && body.her.username);
        const herPass = String((body.her && body.her.password) || '');

        if (!meName || !meUser || mePass.length < 4 || !herName || !herUser || herPass.length < 4) {
          return sendJson(res, 400, { ok: false, error: 'Enter names, usernames, and passwords (at least 4 characters) for both accounts.' });
        }
        if (mePass.length > auth.MAX_PASSWORD_LENGTH || herPass.length > auth.MAX_PASSWORD_LENGTH) {
          return sendJson(res, 400, { ok: false, error: 'Password is too long.' });
        }
        if (meUser === herUser) {
          return sendJson(res, 400, { ok: false, error: 'Choose two different usernames so you can each sign in separately.' });
        }

        const setupResult = await storage.updateJson(AUTH_OBJECT, (existing) => {
          const rec = existing || auth.createDefaultAuthRecord();
          if (rec.configured) {
            return { data: rec, write: false, conflict: true };
          }
          if (!rec.sessionSecret) {
            rec.sessionSecret = process.env.SESSION_SECRET || auth.createDefaultAuthRecord().sessionSecret;
          }
          rec.configured = true;
          rec.accounts.me = { id: 'me', name: meName, username: meUser, passwordHash: auth.hashPassword(mePass) };
          rec.accounts.her = { id: 'her', name: herName, username: herUser, passwordHash: auth.hashPassword(herPass) };
          return { data: rec, write: true, conflict: false };
        });

        if (setupResult.conflict) {
          return sendJson(res, 409, { ok: false, error: 'Workspace accounts are already set up. Please sign in.' });
        }

        const authRec = setupResult.data;
        cachedAuth = authRec;
        cachedAuthAt = Date.now();

        await storage.updateJson(STATE_OBJECT, (existing) => {
          const state = existing ? store.normalizeState(existing) : store.createStarterState();
          state.members.me.name = meName;
          state.members.her.name = herName;
          state.meta.updatedAt = new Date().toISOString();
          state.meta.revision = (Number(state.meta.revision) || 1) + 1;
          return { data: state, write: true };
        });

        const token = auth.signSession({ uid: 'me', exp: Date.now() + auth.SESSION_TTL_MS }, authRec.sessionSecret);
        const isNativeClient = String(req.headers['x-pt-client'] || '').toLowerCase() === 'android';
        return sendJson(
          res,
          200,
          {
            ok: true,
            user: { id: 'me', name: meName, username: meUser },
            ...(isNativeClient ? { sessionToken: token } : {}),
            ...auth.sanitizeAuthPublic(authRec),
          },
          { 'Set-Cookie': auth.buildSessionCookie(token, isSecureRequest(req)) }
        );
      }

      if (urlPath === '/api/auth/login' && method === 'POST') {
        const ip = getClientIp(req);
        if (loginLimiter.isBlocked(ip)) {
          return sendJson(res, 429, { ok: false, error: 'Too many failed attempts. Wait 15 minutes and try again.' });
        }
        const authRec = await loadAuthRecord();
        if (!authRec.configured) {
          return sendJson(res, 400, { ok: false, error: 'Accounts are not set up yet.' });
        }
        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        }
        if (!isPlainObject(body)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        }
        const username = auth.normalizeUsername(body.username);
        const password = String(body.password || '');

        const account = Object.values(authRec.accounts).find((a) => a.username === username);
        // Always run scrypt verification (against a dummy hash when user is absent) to avoid username timing leaks
        const passwordOk = auth.verifyPassword(password, account ? account.passwordHash : auth.DUMMY_PASSWORD_HASH);
        if (!account || !passwordOk) {
          loginLimiter.recordFailure(ip);
          return sendJson(res, 401, { ok: false, error: 'Incorrect username or password.' });
        }

        loginLimiter.reset(ip);
        const token = auth.signSession({ uid: account.id, exp: Date.now() + auth.SESSION_TTL_MS }, authRec.sessionSecret);
        const isNativeClient = String(req.headers['x-pt-client'] || '').toLowerCase() === 'android';
        return sendJson(
          res,
          200,
          {
            ok: true,
            user: { id: account.id, name: account.name, username: account.username },
            ...(isNativeClient ? { sessionToken: token } : {}),
            ...auth.sanitizeAuthPublic(authRec),
          },
          { 'Set-Cookie': auth.buildSessionCookie(token, isSecureRequest(req)) }
        );
      }

      if (urlPath === '/api/auth/logout' && method === 'POST') {
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': auth.buildSessionCookie('', isSecureRequest(req), true) }
        );
      }

      if (urlPath === '/api/auth/update-account' && method === 'POST') {
        const { allowed } = await getSessionUser(req);
        if (!allowed) return sendJson(res, 401, { ok: false, error: 'Sign in required' });

        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        }
        if (!isPlainObject(body)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        }

        const targetId = body.accountId === 'her' ? 'her' : 'me';
        const otherId = targetId === 'me' ? 'her' : 'me';

        const updateResult = await storage.updateJson(AUTH_OBJECT, (existing) => {
          const rec = existing || auth.createDefaultAuthRecord();
          const target = rec.accounts[targetId];
          const nextName = String(body.name || target.name).trim();
          const nextUser = auth.normalizeUsername(body.username || target.username);
          const nextPass = String(body.newPassword || '');

          if (!nextName || !nextUser) {
            return { data: rec, write: false, errorStatus: 400, error: 'Name and username are required.' };
          }
          if (nextUser === rec.accounts[otherId].username) {
            return { data: rec, write: false, errorStatus: 400, error: 'Username is already used by the other account.' };
          }
          if (nextPass && nextPass.length < 4) {
            return { data: rec, write: false, errorStatus: 400, error: 'New password must be at least 4 characters.' };
          }
          if (nextPass.length > auth.MAX_PASSWORD_LENGTH) {
            return { data: rec, write: false, errorStatus: 400, error: 'New password is too long.' };
          }

          target.name = nextName;
          target.username = nextUser;
          if (nextPass) target.passwordHash = auth.hashPassword(nextPass);
          return { data: rec, write: true, nextName };
        });

        if (updateResult.error) {
          return sendJson(res, updateResult.errorStatus || 400, { ok: false, error: updateResult.error });
        }

        cachedAuth = updateResult.data;
        cachedAuthAt = Date.now();

        const stateOutcome = await storage.updateJson(STATE_OBJECT, (existing) => {
          const state = existing ? store.normalizeState(existing) : store.createStarterState();
          state.members[targetId].name = updateResult.nextName;
          state.meta.updatedAt = new Date().toISOString();
          state.meta.revision = (Number(state.meta.revision) || 1) + 1;
          return { data: state, write: true };
        });

        return sendJson(res, 200, {
          ok: true,
          revision: stateOutcome.data.meta.revision,
          ...auth.sanitizeAuthPublic(updateResult.data),
        });
      }

      // Public OTA Android update manifest (read-only)
      if (urlPath === '/api/app-update' && method === 'GET') {
        return sendJson(res, 200, readAppUpdateManifest());
      }

      // ---- PROTECTED API ENDPOINTS ----
      let activeSession = null;
      let effectiveUserId = null;
      if (urlPath.startsWith('/api/')) {
        const authCheck = await getSessionUser(req);
        if (!authCheck.allowed) {
          return sendJson(res, 401, { ok: false, error: 'Sign in required' });
        }
        activeSession = authCheck.session;
        const headerUser = String(req.headers['x-active-user'] || '').trim().toLowerCase();
        effectiveUserId = (headerUser === 'me' || headerUser === 'her') ? headerUser : activeSession.id;
      }

      if (urlPath === '/api/state/version' && method === 'GET') {
        const raw = await storage.readJson(STATE_OBJECT);
        const normalized = raw ? store.normalizeState(raw) : null;
        return sendJson(res, 200, {
          ok: true,
          revision: (normalized && normalized.meta && normalized.meta.revision) || 0,
          updatedAt: (normalized && normalized.meta && normalized.meta.updatedAt) || null,
          unreadCount: normalized ? store.getUnreadActivityCount(normalized, effectiveUserId) : 0,
          serverTime: new Date().toISOString(),
        });
      }

      if (urlPath === '/api/notifications' && method === 'GET') {
        const raw = await storage.readJson(STATE_OBJECT);
        const state = raw ? store.normalizeState(raw) : store.createStarterState();
        return sendJson(res, 200, {
          ok: true,
          revision: state.meta.revision || 0,
          ...buildNotificationDigest(state, effectiveUserId),
        });
      }

      if (urlPath === '/api/notifications/read' && method === 'POST') {
        const raw = await readRequestBody(req);
        let body = {};
        if (raw && raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
          }
          if (!isPlainObject(body)) {
            return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
          }
        }
        const ids = Array.isArray(body.ids) ? new Set(body.ids.map(String)) : null;
        const bodyUser = String(body.userId || '').trim().toLowerCase();
        const uid = (bodyUser === 'me' || bodyUser === 'her') ? bodyUser : effectiveUserId;

        const outcome = await storage.updateJson(STATE_OBJECT, (existing) => {
          if (!existing) return { data: store.createStarterState(), write: false, changed: false };
          const state = store.normalizeState(existing);
          let changed = false;
          for (const ev of state.activity || []) {
            if (!ev) continue;
            if (ev.actorId === uid || (ev.targetId !== uid && ev.targetId !== 'both')) continue;
            if (ids && !ids.has(ev.id)) continue;
            if (!ev.readBy[uid]) {
              ev.readBy[uid] = true;
              changed = true;
            }
          }
          if (!changed) return { data: state, write: false, changed: false };
          state.meta.updatedAt = new Date().toISOString();
          state.meta.revision = (Number(state.meta.revision) || 1) + 1;
          return { data: state, write: true, changed: true };
        });

        return sendJson(res, 200, {
          ok: true,
          revision: outcome.data.meta.revision || 0,
          unreadCount: store.getUnreadActivityCount(outcome.data, uid),
        });
      }

      if (urlPath === '/api/state' && method === 'GET') {
        const raw = await storage.readJson(STATE_OBJECT);
        if (!raw) {
          return sendJson(res, 200, { empty: true, state: null });
        }
        const normalized = store.normalizeState(raw);
        return sendJson(res, 200, {
          empty: false,
          state: normalized,
          unreadCount: store.getUnreadActivityCount(normalized, effectiveUserId),
        });
      }

      if (urlPath === '/api/state' && method === 'PUT') {
        const raw = await readRequestBody(req);
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return sendJson(res, 400, { ok: false, error: 'State must be a JSON object' });
        }

        // Accept either raw state object (legacy/v3) or { state, baseRevision } envelope
        let incomingRaw = parsed;
        let baseRevision = null;
        if (Object.prototype.hasOwnProperty.call(parsed, 'state')) {
          if (!isPlainObject(parsed.state)) {
            return sendJson(res, 400, { ok: false, error: 'State must be a JSON object' });
          }
          incomingRaw = parsed.state;
          if (parsed.baseRevision !== undefined && parsed.baseRevision !== null && String(parsed.baseRevision).trim() !== '') {
            baseRevision = Number(parsed.baseRevision);
          }
        } else if (req.headers['x-base-revision'] !== undefined && String(req.headers['x-base-revision']).trim() !== '') {
          baseRevision = Number(req.headers['x-base-revision']);
        }
        if (baseRevision !== null && !Number.isFinite(baseRevision)) {
          baseRevision = null;
        }

        const actorId = effectiveUserId;
        let generatedEvents = [];

        const outcome = await storage.updateJson(STATE_OBJECT, (existing) => {
          const current = existing ? store.normalizeState(existing) : null;
          const currentRev = (current && current.meta && Number(current.meta.revision)) || 0;
          const incoming = store.normalizeState(incomingRaw);

          let finalState;
          let merged = false;
          if (current && baseRevision !== null && baseRevision < currentRev) {
            finalState = store.mergeStates(current, incoming);
            merged = true;
          } else {
            finalState = incoming;
            // Always preserve server-side activity events & merged readBy flags so a stale client never drops alerts
            if (current) {
              finalState.activity = store.mergeActivityLists(current.activity, finalState.activity);
            }
          }

          generatedEvents = generateActivityEvents(current, finalState, actorId);
          if (generatedEvents.length > 0) {
            finalState.activity = [...generatedEvents, ...(finalState.activity || [])].slice(0, 40);
          }

          const nextRev = currentRev + 1;
          finalState.meta = {
            ...(finalState.meta || {}),
            version: store.SCHEMA_VERSION,
            revision: nextRev,
            updatedAt: new Date().toISOString(),
          };
          return { data: finalState, write: true, merged };
        });

        const saved = outcome.data;
        if (generatedEvents.length > 0) {
          sendNtfyAlerts(saved, generatedEvents);
        }

        return sendJson(res, 200, {
          ok: true,
          revision: saved.meta.revision,
          savedAt: saved.meta.updatedAt,
          merged: Boolean(outcome.merged),
          ...(outcome.merged || generatedEvents.length > 0 ? { state: saved } : {}),
          unreadCount: store.getUnreadActivityCount(saved, actorId),
        });
      }

      if (urlPath === '/api/cheer' && method === 'POST') {
        const raw = await readRequestBody(req);
        let body = {};
        if (raw && raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
          }
          if (!isPlainObject(body)) {
            return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
          }
        }
        const actorId = effectiveUserId;
        const targetId = actorId === 'her' ? 'me' : 'her';
        const customMsg = String(body.message || '').trim().slice(0, 160);
        let createdEvent = null;

        const outcome = await storage.updateJson(STATE_OBJECT, (existing) => {
          const state = existing ? store.normalizeState(existing) : store.createStarterState();
          const actorName = (state.members && state.members[actorId] && state.members[actorId].name) || (actorId === 'her' ? 'Bharti' : 'Jatin');
          const text = customMsg || (actorId === 'her' ? `${actorName} cheered you on!` : `${actorName} sent you a cheer!`);
          createdEvent = {
            id: store.makeId('act'),
            type: 'partner_cheer',
            actorId,
            targetId,
            title: text,
            tab: 'habits',
            createdAt: new Date().toISOString(),
            readBy: { [actorId]: true },
          };
          state.activity = [createdEvent, ...(state.activity || [])].slice(0, 40);
          state.meta = {
            ...(state.meta || {}),
            version: store.SCHEMA_VERSION,
            revision: (Number(state.meta && state.meta.revision) || 0) + 1,
            updatedAt: new Date().toISOString(),
          };
          return { data: state, write: true };
        });

        if (createdEvent) {
          sendNtfyAlerts(outcome.data, [createdEvent]);
        }
        return sendJson(res, 200, {
          ok: true,
          revision: outcome.data.meta.revision,
          event: createdEvent,
        });
      }

      if (urlPath === '/api/app-update/notify' && method === 'POST') {
        const manifest = readAppUpdateManifest();
        const actorId = effectiveUserId;
        const targetId = actorId === 'her' ? 'me' : 'her';
        const verLabel = manifest.versionName ? `v${manifest.versionName}` : 'a new version';
        let createdEvent = null;

        const outcome = await storage.updateJson(STATE_OBJECT, (existing) => {
          const state = existing ? store.normalizeState(existing) : store.createStarterState();
          const actorName = (state.members && state.members[actorId] && state.members[actorId].name) || (actorId === 'her' ? 'Bharti' : 'Jatin');
          createdEvent = {
            id: store.makeId('act'),
            type: 'app_update',
            actorId,
            targetId,
            title: `${actorName} pushed PersonalTrack ${verLabel} — tap to update`,
            tab: 'habits',
            createdAt: new Date().toISOString(),
            readBy: { [actorId]: true },
          };
          state.activity = [createdEvent, ...(state.activity || [])].slice(0, 40);
          state.meta = {
            ...(state.meta || {}),
            version: store.SCHEMA_VERSION,
            revision: (Number(state.meta && state.meta.revision) || 0) + 1,
            updatedAt: new Date().toISOString(),
          };
          return { data: state, write: true };
        });

        if (createdEvent) {
          sendNtfyAlerts(outcome.data, [createdEvent]);
        }
        return sendJson(res, 200, {
          ok: true,
          revision: outcome.data.meta.revision,
          versionName: manifest.versionName,
          event: createdEvent,
        });
      }

      if (urlPath === '/api/backup' && method === 'POST') {
        const state = await storage.readJson(STATE_OBJECT);
        if (!state) {
          return sendJson(res, 404, { ok: false, error: 'No saved state to back up yet' });
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupPath = await storage.saveBackup(`personaltrack-${stamp}.json`, state);
        return sendJson(res, 200, { ok: true, backupPath });
      }

      if (urlPath.startsWith('/api/')) {
        return sendJson(res, 404, { ok: false, error: 'Not found' });
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      }

      const filePath = resolveStaticFile(urlPath);
      if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(filePath);
      const headers = {
        'Content-Type': contentType,
        'Cache-Control': urlPath === '/sw.js' ? 'no-cache, no-store, must-revalidate' : 'no-cache',
        ...SECURITY_HEADERS,
      };
      if (urlPath === '/sw.js') {
        headers['Service-Worker-Allowed'] = '/';
      }
      res.writeHead(200, headers);
      if (method === 'HEAD') res.end();
      else res.end(content);
    } catch (err) {
      if (err && (err.statusCode === 413 || err.message === 'Payload too large')) {
        return sendJson(res, 413, { ok: false, error: 'Payload too large' }, { Connection: 'close' });
      }
      sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
    }
  });

  server.storageMode = storage.mode;

  server.on('close', () => {
    if (typeof storage.close === 'function') {
      storage.close().catch(() => {});
    }
  });

  return server;
}

function openBrowser(url) {
  if (process.platform === 'win32') exec(`start "" "${url}"`);
  else if (process.platform === 'darwin') exec(`open "${url}"`);
  else exec(`xdg-open "${url}"`);
}

if (require.main === module) {
  const shouldOpen = process.argv.includes('--open');
  const server = createServer();
  server.listen(DEFAULT_PORT, BIND_HOST, () => {
    const displayHost = BIND_HOST === '0.0.0.0' ? 'localhost' : BIND_HOST;
    const url = `http://${displayHost}:${DEFAULT_PORT}`;
    console.log('');
    console.log(`  PersonalTrack running on ${url} (storage: ${server.storageMode})`);
    console.log('');
    if (shouldOpen && !process.env.K_SERVICE) {
      openBrowser(url);
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${DEFAULT_PORT} is already in use.`);
      if (shouldOpen) openBrowser(`http://127.0.0.1:${DEFAULT_PORT}`);
    } else {
      console.error('Server error:', err);
      process.exit(1);
    }
  });
}

module.exports = { createServer };
