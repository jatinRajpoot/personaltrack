'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec, spawn } = require('node:child_process');

const store = require('./public/store.js');
const autopilot = require('./public/autopilot.js');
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
};

const MAX_BODY_BYTES = 5 * 1024 * 1024;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function resolveStaticFile(urlPath) {
  const cleanPath = decodeURIComponent(urlPath.split('?')[0]);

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

function sendWindowsDesktopNotification(title, body) {
  if (process.platform !== 'win32' || process.env.K_SERVICE) return;
  const safeTitle = String(title || 'PersonalTrack').replace(/[\r\n'"]+/g, ' ').slice(0, 90);
  const safeBody = String(body || '').replace(/[\r\n'"]+/g, ' ').slice(0, 220);

  const psScript = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$n = New-Object System.Windows.Forms.NotifyIcon',
    '$n.Icon = [System.Drawing.SystemIcons]::Information',
    '$n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::Info',
    `$n.BalloonTipTitle = '${safeTitle}'`,
    `$n.BalloonTipText = '${safeBody}'`,
    '$n.Visible = $true',
    '$n.ShowBalloonTip(8000)',
    'Start-Sleep -Seconds 6',
    '$n.Dispose()',
  ].join('; ');

  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', psScript], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    // Ignore notification errors
  }
}

async function sendRemotePush(apConfig, title, body) {
  const results = [];
  const topic = String((apConfig && apConfig.ntfyTopic) || '').trim();
  if (topic) {
    const cleanTopic = topic.replace(/^https?:\/\/ntfy\.sh\//i, '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleanTopic) {
      try {
        const res = await fetch(`https://ntfy.sh/${encodeURIComponent(cleanTopic)}`, {
          method: 'POST',
          headers: {
            Title: String(title || 'PersonalTrack').slice(0, 120),
            Priority: 'default',
          },
          body: String(body || ''),
        });
        results.push({ channel: 'ntfy', ok: res.ok });
      } catch (err) {
        results.push({ channel: 'ntfy', ok: false, error: err.message });
      }
    }
  }

  const webhookUrl = String((apConfig && apConfig.webhookUrl) || '').trim();
  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: `**${title}**\n${body}`,
          text: `${title}: ${body}`,
          title,
          body,
          source: 'PersonalTrack',
        }),
      });
      results.push({ channel: 'webhook', ok: res.ok });
    } catch (err) {
      results.push({ channel: 'webhook', ok: false, error: err.message });
    }
  }

  return results;
}

function isWindowsAutostartEnabled() {
  if (process.platform !== 'win32' || !process.env.APPDATA || process.env.K_SERVICE) return false;
  const shortcut = path.join(
    process.env.APPDATA,
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'PersonalTrackLifeOS.lnk'
  );
  return fs.existsSync(shortcut);
}

function isSecureRequest(req) {
  const proto = req.headers['x-forwarded-proto'];
  if (proto) return String(proto).split(',')[0].trim() === 'https';
  return Boolean(req.socket && req.socket.encrypted);
}

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function createServer(options = {}) {
  const storage = options.storage || createStorage({ dataDir: options.dataDir, gcsBucket: options.gcsBucket });
  const disableNotifications = Boolean(options.disableNotifications);
  const cronSecret = options.cronSecret || process.env.CRON_SECRET || '';
  const loginLimiter = new auth.RateLimiter(15, 15 * 60 * 1000);

  let lastAutopilotTick = null;
  let schedulerInterval = null;
  let cachedAuth = null;
  let cachedAuthAt = 0;

  async function loadAuthRecord(forceFresh = false) {
    // Keep cache short (5s) so multi-instance or fresh setups never serve stale auth state
    if (!forceFresh && cachedAuth && Date.now() - cachedAuthAt < 5000) return cachedAuth;
    let rec = await storage.readJson(AUTH_OBJECT);
    if (!rec) {
      rec = auth.createDefaultAuthRecord();
      await storage.writeJson(AUTH_OBJECT, rec);
    } else if (!rec.sessionSecret) {
      rec.sessionSecret = process.env.SESSION_SECRET || auth.createDefaultAuthRecord().sessionSecret;
      await storage.writeJson(AUTH_OBJECT, rec);
    }
    cachedAuth = rec;
    cachedAuthAt = Date.now();
    return rec;
  }

  async function saveAuthRecord(rec) {
    cachedAuth = rec;
    cachedAuthAt = Date.now();
    await storage.writeJson(AUTH_OBJECT, rec);
  }

  async function loadOrInitState() {
    const raw = await storage.readJson(STATE_OBJECT);
    if (!raw) {
      const fresh = autopilot.ensureAutopilotState(store.createStarterState());
      await storage.writeJson(STATE_OBJECT, fresh);
      return fresh;
    }
    return autopilot.ensureAutopilotState(store.normalizeState(raw));
  }

  async function getSessionUser(req) {
    const authRec = await loadAuthRecord();
    if (!authRec.configured) {
      return { authRec, session: null, allowed: false };
    }
    const cookies = auth.parseCookies(req.headers.cookie);
    const token = cookies[auth.SESSION_COOKIE];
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

  async function runAutopilotTick(now = new Date()) {
    lastAutopilotTick = now.toISOString();
    const state = await loadOrInitState();
    const tz = (state.settings && state.settings.timezone) || store.DEFAULT_TZ;
    const todayKey = store.getDateKey(now, tz);
    const { changed, actions } = autopilot.runDailyAutopilot(state, todayKey);

    const remindersSent = [];
    const dueReminders = autopilot.getDueReminders(state, now);
    for (const rem of dueReminders) {
      remindersSent.push(rem);
      if (!disableNotifications) {
        if (state.autopilot.desktopNotifications) {
          sendWindowsDesktopNotification(rem.title, rem.body);
        }
        await sendRemotePush(state.autopilot, rem.title, rem.body);
      }
      state.autopilotLog.unshift({
        id: store.makeId('ap'),
        at: now.toISOString(),
        message: `Sent alert: ${rem.title} — ${rem.body}`,
      });
    }

    let backedUp = false;
    if (state.autopilot.enabled && state.autopilot.autoBackupDaily && state.autopilot.lastBackupDate !== todayKey) {
      await storage.saveBackup(`auto-${todayKey}.json`, state);
      state.autopilot.lastBackupDate = todayKey;
      backedUp = true;
    }

    if (changed || remindersSent.length > 0 || backedUp) {
      state.meta.updatedAt = now.toISOString();
      state.meta.revision = (Number(state.meta.revision) || 1) + 1;
      await storage.writeJson(STATE_OBJECT, state);
    }

    return { actions, remindersSent, backedUp, state };
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method || 'GET';
    const urlPath = (req.url || '/').split('?')[0];

    try {
      // Public health endpoint (Cloud Run liveness probe)
      if (urlPath === '/api/health' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          mode: storage.mode === 'gcs' ? 'cloud' : 'local',
          storage: storage.mode,
          autostartInstalled: isWindowsAutostartEnabled(),
          lastAutopilotTick,
          timestamp: new Date().toISOString(),
        });
      }

      // Cloud Scheduler cron endpoint (secret header protected)
      if (urlPath === '/api/cron/autopilot' && method === 'POST') {
        const provided = req.headers['x-cron-secret'] || '';
        if (!cronSecret || provided !== cronSecret) {
          return sendJson(res, 403, { ok: false, error: 'Forbidden' });
        }
        const result = await runAutopilotTick(new Date());
        return sendJson(res, 200, {
          ok: true,
          actions: result.actions.length,
          remindersSent: result.remindersSent.length,
          backedUp: result.backedUp,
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
          mode: storage.mode === 'gcs' ? 'cloud' : 'local',
        });
      }

      if (urlPath === '/api/auth/setup' && method === 'POST') {
        const authRec = await loadAuthRecord(true);
        if (authRec.configured) {
          return sendJson(res, 409, { ok: false, error: 'Workspace accounts are already set up. Please sign in.' });
        }
        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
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
        if (meUser === herUser) {
          return sendJson(res, 400, { ok: false, error: 'Choose two different usernames so you can each sign in separately.' });
        }

        authRec.configured = true;
        authRec.accounts.me = { id: 'me', name: meName, username: meUser, passwordHash: auth.hashPassword(mePass) };
        authRec.accounts.her = { id: 'her', name: herName, username: herUser, passwordHash: auth.hashPassword(herPass) };
        await saveAuthRecord(authRec);

        // Sync display names into shared workspace state immediately
        const state = await loadOrInitState();
        state.members.me.name = meName;
        state.members.her.name = herName;
        state.meta.updatedAt = new Date().toISOString();
        state.meta.revision = (Number(state.meta.revision) || 1) + 1;
        await storage.writeJson(STATE_OBJECT, state);

        const token = auth.signSession({ uid: 'me', exp: Date.now() + auth.SESSION_TTL_MS }, authRec.sessionSecret);
        return sendJson(
          res,
          200,
          {
            ok: true,
            user: { id: 'me', name: meName, username: meUser },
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
        const username = auth.normalizeUsername(body.username);
        const password = String(body.password || '');

        const account = Object.values(authRec.accounts).find((a) => a.username === username);
        if (!account || !auth.verifyPassword(password, account.passwordHash)) {
          loginLimiter.recordFailure(ip);
          return sendJson(res, 401, { ok: false, error: 'Incorrect username or password.' });
        }

        loginLimiter.reset(ip);
        const token = auth.signSession({ uid: account.id, exp: Date.now() + auth.SESSION_TTL_MS }, authRec.sessionSecret);
        return sendJson(
          res,
          200,
          {
            ok: true,
            user: { id: account.id, name: account.name, username: account.username },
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
        const { authRec, allowed } = await getSessionUser(req);
        if (!allowed) return sendJson(res, 401, { ok: false, error: 'Sign in required' });

        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
        }

        const targetId = body.accountId === 'her' ? 'her' : 'me';
        const otherId = targetId === 'me' ? 'her' : 'me';
        const target = authRec.accounts[targetId];

        const nextName = String(body.name || target.name).trim();
        const nextUser = auth.normalizeUsername(body.username || target.username);
        const nextPass = String(body.newPassword || '');

        if (!nextName || !nextUser) {
          return sendJson(res, 400, { ok: false, error: 'Name and username are required.' });
        }
        if (nextUser === authRec.accounts[otherId].username) {
          return sendJson(res, 400, { ok: false, error: 'Username is already used by the other account.' });
        }
        if (nextPass && nextPass.length < 4) {
          return sendJson(res, 400, { ok: false, error: 'New password must be at least 4 characters.' });
        }

        target.name = nextName;
        target.username = nextUser;
        if (nextPass) target.passwordHash = auth.hashPassword(nextPass);
        await saveAuthRecord(authRec);

        const state = await loadOrInitState();
        state.members[targetId].name = nextName;
        state.meta.updatedAt = new Date().toISOString();
        state.meta.revision = (Number(state.meta.revision) || 1) + 1;
        await storage.writeJson(STATE_OBJECT, state);

        return sendJson(res, 200, {
          ok: true,
          ...auth.sanitizeAuthPublic(authRec),
        });
      }

      // ---- PROTECTED API ENDPOINTS ----
      if (urlPath.startsWith('/api/')) {
        const { allowed } = await getSessionUser(req);
        if (!allowed) {
          return sendJson(res, 401, { ok: false, error: 'Sign in required' });
        }
      }

      if (urlPath === '/api/state/version' && method === 'GET') {
        const raw = await storage.readJson(STATE_OBJECT);
        return sendJson(res, 200, {
          ok: true,
          revision: (raw && raw.meta && raw.meta.revision) || 0,
          updatedAt: (raw && raw.meta && raw.meta.updatedAt) || null,
        });
      }

      if (urlPath === '/api/state' && method === 'GET') {
        const raw = await storage.readJson(STATE_OBJECT);
        if (!raw) {
          return sendJson(res, 200, { empty: true, state: null });
        }
        const normalized = autopilot.ensureAutopilotState(store.normalizeState(raw));
        return sendJson(res, 200, { empty: false, state: normalized });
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
        const current = await storage.readJson(STATE_OBJECT);
        const nextRev = ((current && current.meta && Number(current.meta.revision)) || 0) + 1;
        parsed.meta = {
          ...(parsed.meta || {}),
          version: 2,
          revision: nextRev,
          updatedAt: new Date().toISOString(),
        };
        await storage.writeJson(STATE_OBJECT, parsed);
        return sendJson(res, 200, { ok: true, revision: nextRev, savedAt: parsed.meta.updatedAt });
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

      if (urlPath === '/api/autopilot/status' && method === 'GET') {
        const state = await storage.readJson(STATE_OBJECT);
        return sendJson(res, 200, {
          ok: true,
          mode: storage.mode === 'gcs' ? 'cloud' : 'local',
          schedulerRunning: Boolean(schedulerInterval) || storage.mode === 'gcs',
          autostartInstalled: isWindowsAutostartEnabled(),
          lastAutopilotTick,
          enabled: state ? Boolean(state.autopilot && state.autopilot.enabled) : true,
          lastDailyRunDate: state && state.autopilot ? state.autopilot.lastDailyRunDate : null,
          lastBackupDate: state && state.autopilot ? state.autopilot.lastBackupDate : null,
        });
      }

      if (urlPath === '/api/autopilot/run' && method === 'POST') {
        const result = await runAutopilotTick(new Date());
        return sendJson(res, 200, {
          ok: true,
          actions: result.actions,
          remindersSent: result.remindersSent.length,
          backedUp: result.backedUp,
          state: result.state,
        });
      }

      if (urlPath === '/api/autopilot/test-notify' && method === 'POST') {
        const state = await loadOrInitState();
        const guidance = autopilot.getCurrentGuidance(state, new Date(), 'me');
        const title = `PersonalTrack — ${guidance.block}`;
        const body = guidance.headline;
        let remote = [];
        if (!disableNotifications) {
          sendWindowsDesktopNotification(title, body);
          remote = await sendRemotePush(state.autopilot, title, body);
        }
        return sendJson(res, 200, { ok: true, title, body, remote });
      }

      if (method !== 'GET' && method !== 'HEAD') {
        return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      }

      const filePath = resolveStaticFile(urlPath);
      if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });
      if (method === 'HEAD') res.end();
      else res.end(content);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
    }
  });

  if (!options.disableScheduler && !process.env.K_SERVICE) {
    setTimeout(() => {
      runAutopilotTick(new Date()).catch(() => {});
    }, 1500);
    schedulerInterval = setInterval(() => {
      runAutopilotTick(new Date()).catch(() => {});
    }, 60 * 1000);
    schedulerInterval.unref();
  }

  server.on('close', () => {
    if (schedulerInterval) {
      clearInterval(schedulerInterval);
      schedulerInterval = null;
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
    console.log(`  PersonalTrack shared workspace running on ${url} (storage: ${process.env.GCS_BUCKET ? 'gcs' : 'local'})`);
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
