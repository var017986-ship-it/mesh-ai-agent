import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDatabase } from '../../src/main/persistence/database';
import { SecretsService, type SecretCryptoBackend } from '../../src/main/secrets/secretsService';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesh-ai-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('LocalDatabase & SecretsService', () => {
  it('persists chats, redacts secrets in messages/events, and wipes cleanly', async () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'test.sqlite');

    const db = new LocalDatabase({ dbPath });
    await db.init();

    const chat = db.createChat('chat_1', 'ЦДЗ по математике');
    db.addMessage({
      id: 'msg_1',
      chatId: chat.id,
      role: 'user',
      content: 'Мой ключ sk-pv-supersecretkey123456',
      createdAt: new Date().toISOString(),
    });
    db.close();

    // Reopen from disk
    const db2 = new LocalDatabase({ dbPath });
    await db2.init();
    const chats = db2.listChats();
    expect(chats).toHaveLength(1);
    expect(chats[0].title).toBe('ЦДЗ по математике');

    const msgs = db2.listMessages('chat_1');
    expect(msgs[0].content).not.toContain('sk-pv-supersecretkey123456');
    expect(msgs[0].content).toContain('[REDACTED_PLUSVIBE_KEY]');

    db2.wipeAll();
    expect(db2.listChats()).toHaveLength(0);
    db2.close();
    db2.close();
    expect(db2.getSettings().mode).toBe('safe');
  });

  it('encrypts API key via backend and never stores plaintext on disk', () => {
    const dir = createTempDir();
    const mockBackend: SecretCryptoBackend = {
      isAvailable: () => true,
      encrypt: (text) => Buffer.from(text.split('').reverse().join(''), 'utf8'),
      decrypt: (buf) => buf.toString('utf8').split('').reverse().join(''),
    };

    const secrets = new SecretsService(dir, mockBackend);
    expect(secrets.hasApiKey()).toBe(false);

    secrets.setApiKey('sk-pv-my-secret-9988');
    expect(secrets.hasApiKey()).toBe(true);
    expect(secrets.getApiKey()).toBe('sk-pv-my-secret-9988');
    expect(secrets.getMaskedHint()).toBe('sk-pv-••••••9988');

    const rawFile = fs.readFileSync(path.join(dir, 'secrets.dpapi.json'), 'utf8');
    expect(rawFile).not.toContain('sk-pv-my-secret-9988');

    secrets.deleteApiKey();
    expect(secrets.hasApiKey()).toBe(false);
  });
});
