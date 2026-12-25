'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const nonce = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');

  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        // Brief synchronous backoff for transient Windows AV/indexer file locks
        const waitUntil = Date.now() + 15 * (attempt + 1);
        while (Date.now() < waitUntil) {
          // spin briefly
        }
        continue;
      }
      break;
    }
  }
  try {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  } catch {
    // ignore cleanup error
  }
  throw lastErr;
}

class KeyedMutex {
  constructor() {
    this.chains = new Map();
  }

  run(key, fn) {
    const prev = this.chains.get(key) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.chains.set(key, tail);

    return prev.then(
      async () => {
        try {
          return await fn();
        } finally {
          release();
          if (this.chains.get(key) === tail) {
            this.chains.delete(key);
          }
        }
      },
      async () => {
        try {
          return await fn();
        } finally {
          release();
          if (this.chains.get(key) === tail) {
            this.chains.delete(key);
          }
        }
      }
    );
  }
}

class LocalStorageDriver {
  constructor(dataDir) {
    this.mode = 'local';
    this.dataDir = dataDir;
    this.backupDir = path.join(dataDir, 'backups');
    this.mutex = new KeyedMutex();
  }

  filePath(name) {
    return path.join(this.dataDir, name);
  }

  async readJson(name) {
    const fp = this.filePath(name);
    if (!fs.existsSync(fp)) return null;
    let lastErr = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        return JSON.parse(fs.readFileSync(fp, 'utf8'));
      } catch (err) {
        lastErr = err;
        if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
          const waitUntil = Date.now() + 15 * (attempt + 1);
          while (Date.now() < waitUntil) {
            // brief backoff for Windows transient file lock during atomic rename
          }
          continue;
        }
        if (err && err.code === 'ENOENT') return null;
        break;
      }
    }
    throw lastErr;
  }

  async writeJson(name, data) {
    return this.mutex.run(name, async () => {
      writeJsonAtomic(this.filePath(name), data);
    });
  }

  async updateJson(name, mutator) {
    return this.mutex.run(name, async () => {
      const current = await this.readJson(name);
      const outcome = await mutator(current);
      if (outcome && Object.prototype.hasOwnProperty.call(outcome, 'data')) {
        if (outcome.write !== false) {
          writeJsonAtomic(this.filePath(name), outcome.data);
        }
        return outcome;
      }
      writeJsonAtomic(this.filePath(name), outcome);
      return { data: outcome };
    });
  }

  async saveBackup(backupName, data) {
    return this.mutex.run('__backups__', async () => {
      ensureDir(this.backupDir);
      const fp = path.join(this.backupDir, backupName);
      writeJsonAtomic(fp, data);
      const files = fs.readdirSync(this.backupDir).filter((f) => f.endsWith('.json')).sort();
      while (files.length > 14) {
        const oldest = files.shift();
        try {
          fs.unlinkSync(path.join(this.backupDir, oldest));
        } catch {
          // Ignore cleanup errors
        }
      }
      return fp;
    });
  }
}

class GcsStorageDriver {
  constructor(bucketName, prefix = 'personaltrack') {
    this.mode = 'gcs';
    this.bucketName = bucketName;
    this.prefix = prefix.replace(/^\/+|\/+$/g, '');
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
    this.mutex = new KeyedMutex();
  }

  objectName(name) {
    return `${this.prefix}/${name.replace(/^\/+/, '')}`;
  }

  async getAccessToken() {
    const now = Date.now();
    if (this.cachedToken && now < this.tokenExpiresAt - 60000) {
      return this.cachedToken;
    }
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      { headers: { 'Metadata-Flavor': 'Google' } }
    );
    if (!res.ok) {
      throw new Error(`Metadata token fetch failed (${res.status})`);
    }
    const json = await res.json();
    this.cachedToken = json.access_token;
    this.tokenExpiresAt = now + (Number(json.expires_in) || 3000) * 1000;
    return this.cachedToken;
  }

  async readJson(name) {
    const token = await this.getAccessToken();
    const obj = encodeURIComponent(this.objectName(name));
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(this.bucketName)}/o/${obj}?alt=media`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      throw new Error(`GCS read failed (${res.status})`);
    }
    return res.json();
  }

  async writeJson(name, data) {
    return this.mutex.run(name, async () => {
      await this._writeRaw(name, data);
    });
  }

  async _writeRaw(name, data) {
    const token = await this.getAccessToken();
    const obj = encodeURIComponent(this.objectName(name));
    const url = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(this.bucketName)}/o?uploadType=media&name=${obj}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(data, null, 2),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`GCS write failed (${res.status}): ${txt.slice(0, 140)}`);
    }
  }

  async updateJson(name, mutator) {
    return this.mutex.run(name, async () => {
      const current = await this.readJson(name);
      const outcome = await mutator(current);
      if (outcome && Object.prototype.hasOwnProperty.call(outcome, 'data')) {
        if (outcome.write !== false) {
          await this._writeRaw(name, outcome.data);
        }
        return outcome;
      }
      await this._writeRaw(name, outcome);
      return { data: outcome };
    });
  }

  async saveBackup(backupName, data) {
    const fullName = `backups/${backupName}`;
    await this.writeJson(fullName, data);
    return `gs://${this.bucketName}/${this.objectName(fullName)}`;
  }
}

class PostgresStorageDriver {
  constructor(connectionString) {
    const { Pool } = require('pg');
    this.mode = 'postgres';
    this.connectionString = connectionString;
    this.pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });
    this.schemaReady = null;
    this.mutex = new KeyedMutex();
  }

  async ensureSchema() {
    if (!this.schemaReady) {
      this.schemaReady = (async () => {
        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS personaltrack_documents (
            name TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS personaltrack_backups (
            name TEXT PRIMARY KEY,
            data JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
        `);
      })().catch((err) => {
        this.schemaReady = null;
        throw err;
      });
    }
    return this.schemaReady;
  }

  async readJson(name) {
    await this.ensureSchema();
    const res = await this.pool.query(
      'SELECT data FROM personaltrack_documents WHERE name = $1',
      [name]
    );
    if (!res.rows.length) return null;
    return res.rows[0].data;
  }

  async writeJson(name, data) {
    return this.mutex.run(name, async () => {
      await this.ensureSchema();
      await this.pool.query(
        `INSERT INTO personaltrack_documents (name, data, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (name)
         DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
        [name, JSON.stringify(data)]
      );
    });
  }

  async updateJson(name, mutator) {
    return this.mutex.run(name, async () => {
      await this.ensureSchema();
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const res = await client.query(
          'SELECT data FROM personaltrack_documents WHERE name = $1 FOR UPDATE',
          [name]
        );
        const current = res.rows.length ? res.rows[0].data : null;
        const outcome = await mutator(current);
        const hasEnvelope = outcome && Object.prototype.hasOwnProperty.call(outcome, 'data');
        const nextData = hasEnvelope ? outcome.data : outcome;
        const shouldWrite = !hasEnvelope || outcome.write !== false;

        if (shouldWrite) {
          await client.query(
            `INSERT INTO personaltrack_documents (name, data, updated_at)
             VALUES ($1, $2::jsonb, NOW())
             ON CONFLICT (name)
             DO UPDATE SET data = EXCLUDED.data, updated_at = NOW()`,
            [name, JSON.stringify(nextData)]
          );
        }
        await client.query('COMMIT');
        return hasEnvelope ? outcome : { data: nextData };
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        client.release();
      }
    });
  }

  async saveBackup(backupName, data) {
    await this.ensureSchema();
    await this.pool.query(
      `INSERT INTO personaltrack_backups (name, data, created_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (name)
       DO UPDATE SET data = EXCLUDED.data, created_at = NOW()`,
      [backupName, JSON.stringify(data)]
    );
    await this.pool.query(`
      DELETE FROM personaltrack_backups
      WHERE name NOT IN (
        SELECT name FROM personaltrack_backups
        ORDER BY created_at DESC
        LIMIT 14
      )
    `);
    return `pg://personaltrack_backups/${backupName}`;
  }

  async close() {
    await this.pool.end();
  }
}

function createStorage(options = {}) {
  if (options.dataDir && !options.databaseUrl && !options.gcsBucket) {
    return new LocalStorageDriver(options.dataDir);
  }
  const databaseUrl = options.databaseUrl || process.env.DATABASE_URL;
  if (databaseUrl) {
    return new PostgresStorageDriver(databaseUrl);
  }
  const bucket = options.gcsBucket || process.env.GCS_BUCKET;
  if (bucket) {
    return new GcsStorageDriver(bucket, options.gcsPrefix || process.env.GCS_PREFIX || 'personaltrack');
  }
  const dataDir = options.dataDir || path.join(__dirname, '..', 'data');
  return new LocalStorageDriver(dataDir);
}

module.exports = { createStorage, LocalStorageDriver, GcsStorageDriver, PostgresStorageDriver, KeyedMutex };
