'use strict';

const fs = require('node:fs');
const path = require('node:path');

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

class LocalStorageDriver {
  constructor(dataDir) {
    this.mode = 'local';
    this.dataDir = dataDir;
    this.backupDir = path.join(dataDir, 'backups');
  }

  filePath(name) {
    return path.join(this.dataDir, name);
  }

  async readJson(name) {
    const fp = this.filePath(name);
    if (!fs.existsSync(fp)) return null;
    return JSON.parse(fs.readFileSync(fp, 'utf8'));
  }

  async writeJson(name, data) {
    writeJsonAtomic(this.filePath(name), data);
  }

  async saveBackup(backupName, data) {
    ensureDir(this.backupDir);
    const fp = path.join(this.backupDir, backupName);
    writeJsonAtomic(fp, data);
    // Keep latest 14 backups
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
  }
}

class GcsStorageDriver {
  constructor(bucketName, prefix = 'personaltrack') {
    this.mode = 'gcs';
    this.bucketName = bucketName;
    this.prefix = prefix.replace(/^\/+|\/+$/g, '');
    this.cachedToken = null;
    this.tokenExpiresAt = 0;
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

  async saveBackup(backupName, data) {
    const fullName = `backups/${backupName}`;
    await this.writeJson(fullName, data);
    return `gs://${this.bucketName}/${this.objectName(fullName)}`;
  }
}

function createStorage(options = {}) {
  const bucket = options.gcsBucket || process.env.GCS_BUCKET;
  if (bucket) {
    return new GcsStorageDriver(bucket, options.gcsPrefix || process.env.GCS_PREFIX || 'personaltrack');
  }
  const dataDir = options.dataDir || path.join(__dirname, '..', 'data');
  return new LocalStorageDriver(dataDir);
}

module.exports = { createStorage, LocalStorageDriver, GcsStorageDriver };
