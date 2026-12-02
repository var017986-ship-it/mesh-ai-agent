const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  { regex: /sk-pv-[A-Za-z0-9_-]{8,}/g, replacement: '[REDACTED_PLUSVIBE_KEY]' },
  { regex: /sk-[A-Za-z0-9_-]{16,}/g, replacement: '[REDACTED_API_KEY]' },
  { regex: /(Bearer\s+)[A-Za-z0-9._-]{12,}/gi, replacement: '$1[REDACTED_TOKEN]' },
  { regex: /(x-api-key['":\s=]+)[A-Za-z0-9._-]{8,}/gi, replacement: '$1[REDACTED_KEY]' },
  { regex: /(cookie['":\s=]+)[^\s\r\n;]{8,}/gi, replacement: '$1[REDACTED_COOKIE]' },
  { regex: /(password['":\s=]+)[^\s&"']{3,}/gi, replacement: '$1[REDACTED_PASSWORD]' },
  { regex: /(пароль[:\s=]+)[^\s,;]{3,}/gi, replacement: '$1[REDACTED_PASSWORD]' },
  { regex: /(sms|смс|код подтверждения)([:\s#-]*)\d{4,8}/giu, replacement: '$1$2[REDACTED_CODE]' },
];

export function redactSecrets(input: string): string {
  let result = input;
  for (const { regex, replacement } of SECRET_PATTERNS) {
    result = result.replace(regex, replacement);
  }
  return result;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) {
    return '••••••';
  }
  return `${trimmed.slice(0, 6)}••••••${trimmed.slice(-4)}`;
}

export function sanitizeUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (/token|key|pass|secret|code|auth|session|cookie/i.test(key)) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return redactSecrets(rawUrl);
  }
}

export function isAllowedBrowserUrl(rawUrl: string): { ok: boolean; normalized?: string; reason?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Пустой URL' };
  }
  if (/\[REDACTED|%5BREDACTED/i.test(trimmed)) {
    return { ok: false, reason: 'URL содержит скрытый токен/параметр ([REDACTED]) и не может быть открыт напрямую' };
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('data:') ||
    lower.startsWith('chrome:') ||
    lower.startsWith('electron:')
  ) {
    return { ok: false, reason: 'Недопустимый протокол URL' };
  }

  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return { ok: false, reason: 'Укажите корректный веб-адрес (https://...)' };
    }
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Разрешены только HTTP и HTTPS' };
    }
    return { ok: true, normalized: parsed.toString() };
  } catch {
    return { ok: false, reason: 'Некорректный формат URL' };
  }
}

export function resolveOmniboxInput(rawInput: string): { ok: boolean; normalized?: string; reason?: string } {
  const direct = isAllowedBrowserUrl(rawInput);
  if (direct.ok) {
    return direct;
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Введите адрес сайта или поисковый запрос' };
  }
  const lower = trimmed.toLowerCase();
  if (
    /\[REDACTED|%5BREDACTED/i.test(trimmed) ||
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('data:') ||
    lower.startsWith('chrome:') ||
    lower.startsWith('electron:')
  ) {
    return direct;
  }
  if (/^localhost(:\d+)?(\/|$)/i.test(trimmed) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(trimmed)) {
    return isAllowedBrowserUrl(`http://${trimmed}`);
  }
  return {
    ok: true,
    normalized: `https://ya.ru/search/?text=${encodeURIComponent(trimmed)}`,
  };
}
