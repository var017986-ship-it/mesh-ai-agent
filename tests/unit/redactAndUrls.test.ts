import { describe, expect, it } from 'vitest';
import { isAllowedBrowserUrl, maskApiKey, redactSecrets, sanitizeUrlForLog } from '../../src/shared/redact';

describe('Secret Redaction & URL Validation', () => {
  it('redacts PlusVibe API keys, tokens, cookies, passwords, and SMS codes', () => {
    const raw =
      'Authorization: Bearer abcdef1234567890 key=sk-pv-1234567890abcdef cookie=session_id=xyz987654321 СМС: 482910';
    const safe = redactSecrets(raw);

    expect(safe).not.toContain('sk-pv-1234567890abcdef');
    expect(safe).not.toContain('abcdef1234567890');
    expect(safe).not.toContain('482910');
    expect(safe).toContain('[REDACTED_PLUSVIBE_KEY]');
    expect(safe).toContain('[REDACTED_TOKEN]');
    expect(safe).toContain('[REDACTED_CODE]');
  });

  it('masks API keys safely for UI display', () => {
    expect(maskApiKey('sk-pv-1234567890abcd')).toBe('sk-pv-••••••abcd');
    expect(maskApiKey('short')).toBe('••••••');
  });

  it('sanitizes sensitive URL query params for logs', () => {
    const cleaned = sanitizeUrlForLog('https://school.mos.ru/diary?token=secret123&day=1');
    expect(cleaned).toContain('day=1');
    expect(cleaned).not.toContain('secret123');
  });

  it('blocks dangerous protocols and normalizes valid domains', () => {
    expect(isAllowedBrowserUrl('javascript:alert(1)').ok).toBe(false);
    expect(isAllowedBrowserUrl('file:///C:/Windows/win.ini').ok).toBe(false);
    expect(isAllowedBrowserUrl('data:text/html,<h1>x</h1>').ok).toBe(false);

    const mesh = isAllowedBrowserUrl('school.mos.ru');
    expect(mesh.ok).toBe(true);
    expect(mesh.normalized).toBe('https://school.mos.ru/');
  });
});
