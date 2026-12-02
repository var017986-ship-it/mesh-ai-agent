import fs from 'node:fs';
import path from 'node:path';
import { maskApiKey } from '../../shared/redact';

export interface SecretCryptoBackend {
  isAvailable(): boolean;
  encrypt(plainText: string): Buffer;
  decrypt(encrypted: Buffer): string;
}

interface SecretEnvelope {
  version: 1;
  encryptedBase64: string;
  updatedAt: string;
}

/**
 * Stores user API key encrypted via OS-backed cryptography (Windows DPAPI via Electron safeStorage).
 * Never stores plaintext secrets in SQLite, JSON settings, logs, or renderer memory.
 */
export class SecretsService {
  private readonly filePath: string;
  private readonly backend: SecretCryptoBackend;

  constructor(storageDir: string, backend: SecretCryptoBackend) {
    this.filePath = path.join(storageDir, 'secrets.dpapi.json');
    this.backend = backend;
  }

  hasApiKey(): boolean {
    return this.getApiKey() !== null;
  }

  getMaskedHint(): string | null {
    const key = this.getApiKey();
    return key ? maskApiKey(key) : null;
  }

  setApiKey(rawKey: string): void {
    const cleaned = rawKey.trim();
    if (cleaned.length < 6) {
      throw new Error('API-ключ слишком короткий');
    }
    if (!this.backend.isAvailable()) {
      throw new Error('Защищённое хранилище Windows DPAPI недоступно');
    }
    const encrypted = this.backend.encrypt(cleaned);
    const envelope: SecretEnvelope = {
      version: 1,
      encryptedBase64: encrypted.toString('base64'),
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  getApiKey(): string | null {
    if (!fs.existsSync(this.filePath)) {
      return null;
    }
    if (!this.backend.isAvailable()) {
      return null;
    }
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const envelope = JSON.parse(raw) as SecretEnvelope;
      if (!envelope?.encryptedBase64) {
        return null;
      }
      const decrypted = this.backend.decrypt(Buffer.from(envelope.encryptedBase64, 'base64'));
      return decrypted.trim() || null;
    } catch {
      return null;
    }
  }

  deleteApiKey(): void {
    if (fs.existsSync(this.filePath)) {
      fs.unlinkSync(this.filePath);
    }
  }
}
