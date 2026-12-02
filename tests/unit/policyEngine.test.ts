import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type BrowserElementMeta, type PageInspection } from '../../src/shared/types';
import { evaluatePolicy } from '../../src/main/policy/policyEngine';

function makePage(overrides: Partial<PageInspection> = {}): PageInspection {
  return {
    url: 'https://uchebnik.mos.ru/cdz/123',
    domain: 'uchebnik.mos.ru',
    title: 'ЦДЗ по математике',
    visibleText: 'Решите уравнение',
    elements: [],
    hasCaptcha: false,
    hasAuthWall: false,
    hasSmsOr2FA: false,
    isAssessmentPage: false,
    detectedSubject: 'Математика',
    ...overrides,
  };
}

function makeElement(overrides: Partial<BrowserElementMeta> = {}): BrowserElementMeta {
  return {
    index: 1,
    tag: 'button',
    type: 'button',
    role: 'button',
    text: 'Далее',
    ariaLabel: '',
    placeholder: '',
    name: '',
    href: '',
    selector: '[data-mesh-agent-idx="1"]',
    isSubmitLike: false,
    isPasswordLike: false,
    disabled: false,
    ...overrides,
  };
}

describe('PolicyEngine', () => {
  it('blocks submit buttons in Safe mode regardless of prompt', () => {
    const settings: AppSettings = structuredClone(DEFAULT_SETTINGS);
    const submitEl = makeElement({ text: 'Сдать работу', isSubmitLike: true });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1, description: 'Сдать работу' },
      currentPage: makePage(),
      targetElement: submitEl,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.category).toBe('submit');
    expect(decision.requiresUserAction).toBe(true);
  });

  it('allows typing answers into regular inputs in Safe mode', () => {
    const settings: AppSettings = structuredClone(DEFAULT_SETTINGS);
    const inputEl = makeElement({ tag: 'input', type: 'text', placeholder: 'Ваш ответ' });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'type', elementIndex: 1, text: '42' },
      currentPage: makePage(),
      targetElement: inputEl,
    });

    expect(decision.allowed).toBe(true);
    expect(decision.category).toBe('input');
  });

  it('always blocks password inputs even in Autonomous mode', () => {
    const settings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      mode: 'autonomous',
      autonomousPermissions: {
        ...DEFAULT_SETTINGS.autonomousPermissions,
        allowAutoSubmit: true,
      },
    };
    const passEl = makeElement({ tag: 'input', type: 'password', isPasswordLike: true });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'type', elementIndex: 1, text: 'secret' },
      currentPage: makePage({ hasAuthWall: true }),
      targetElement: passEl,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.category).toBe('auth');
  });

  it('allows submit in Autonomous mode when permissions match', () => {
    const settings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      mode: 'autonomous',
      autonomousPermissions: {
        allowAutoSubmit: true,
        allowedSites: ['uchebnik.mos.ru'],
        allowedSubjects: ['Математика'],
        allowedHoursEnabled: true,
        allowedHoursStart: '09:00',
        allowedHoursEnd: '21:00',
        confirmAssessments: true,
      },
    };
    const submitEl = makeElement({ text: 'Ответить', isSubmitLike: true });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1, description: 'Ответить' },
      currentPage: makePage(),
      targetElement: submitEl,
      now: new Date(2026, 11, 1, 18, 0),
    });

    expect(decision.allowed).toBe(true);
    expect(decision.category).toBe('submit');
  });

  it('blocks submit on assessment/control work when confirmAssessments is enabled', () => {
    const settings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      mode: 'autonomous',
      autonomousPermissions: {
        ...DEFAULT_SETTINGS.autonomousPermissions,
        allowAutoSubmit: true,
        confirmAssessments: true,
      },
    };
    const submitEl = makeElement({ text: 'Завершить тест', isSubmitLike: true });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1 },
      currentPage: makePage({ isAssessmentPage: true }),
      targetElement: submitEl,
    });

    expect(decision.allowed).toBe(false);
    expect(decision.requiresUserAction).toBe(true);
  });

  it('blocks submit on non-whitelisted site in Autonomous mode', () => {
    const settings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      mode: 'autonomous',
      autonomousPermissions: {
        ...DEFAULT_SETTINGS.autonomousPermissions,
        allowAutoSubmit: true,
        allowedSites: ['uchebnik.mos.ru'],
      },
    };
    const submitEl = makeElement({ text: 'Отправить', isSubmitLike: true });

    const decision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1 },
      currentPage: makePage({ domain: 'other-site.example', url: 'https://other-site.example/form' }),
      targetElement: submitEl,
    });

    expect(decision.allowed).toBe(false);
  });

  it('always blocks CAPTCHA and payment buttons in Autonomous mode', () => {
    const settings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      mode: 'autonomous',
      autonomousPermissions: {
        ...DEFAULT_SETTINGS.autonomousPermissions,
        allowAutoSubmit: true,
      },
    };

    const captchaDecision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1 },
      currentPage: makePage({ hasCaptcha: true }),
      targetElement: makeElement({ text: 'Продолжить' }),
    });
    expect(captchaDecision.allowed).toBe(false);
    expect(captchaDecision.requiresUserAction).toBe(true);

    const payDecision = evaluatePolicy({
      settings,
      toolCall: { tool: 'click', elementIndex: 1 },
      currentPage: makePage(),
      targetElement: makeElement({ text: 'Оплатить подписку' }),
    });
    expect(payDecision.allowed).toBe(false);
    expect(payDecision.category).toBe('payment');
  });
});
