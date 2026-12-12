'use strict';

const crypto = require('node:crypto');

const SESSION_COOKIE = 'pt_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string' || !stored.startsWith('scrypt:')) return false;
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signSession(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySession(token, secret) {
  if (!token || typeof token !== 'string' || !secret) return null;
  const idx = token.indexOf('.');
  if (idx <= 0) return null;
  const body = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || !parsed.exp || Date.now() > parsed.exp) return null;
    if (parsed.uid !== 'me' && parsed.uid !== 'her') return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of String(cookieHeader).split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildSessionCookie(token, isSecure, clear = false) {
  const attrs = [
    `${SESSION_COOKIE}=${clear ? '' : encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isSecure) attrs.push('Secure');
  return attrs.join('; ');
}

function normalizeUsername(u) {
  return String(u || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
}

function createDefaultAuthRecord() {
  return {
    configured: false,
    sessionSecret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    accounts: {
      me: { id: 'me', name: 'Jatin', username: 'jatin', passwordHash: null },
      her: { id: 'her', name: 'Partner', username: 'partner', passwordHash: null },
    },
  };
}

function sanitizeAuthPublic(authRecord) {
  return {
    configured: Boolean(authRecord && authRecord.configured),
    accounts: ['me', 'her'].map((id) => {
      const a = (authRecord && authRecord.accounts && authRecord.accounts[id]) || { id, name: id, username: id };
      return { id: a.id, name: a.name, username: a.username };
    }),
  };
}

// Lightweight login rate limiter (max 15 failures per 15 minutes per IP)
class RateLimiter {
  constructor(maxAttempts = 15, windowMs = 15 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  isBlocked(key) {
    const rec = this.hits.get(key);
    if (!rec) return false;
    if (Date.now() > rec.resetAt) {
      this.hits.delete(key);
      return false;
    }
    return rec.count >= this.maxAttempts;
  }

  recordFailure(key) {
    const now = Date.now();
    const rec = this.hits.get(key);
    if (!rec || now > rec.resetAt) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
    } else {
      rec.count += 1;
    }
  }

  reset(key) {
    this.hits.delete(key);
  }
}

module.exports = {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
  signSession,
  verifySession,
  parseCookies,
  buildSessionCookie,
  normalizeUsername,
  createDefaultAuthRecord,
  sanitizeAuthPublic,
  RateLimiter,
};
