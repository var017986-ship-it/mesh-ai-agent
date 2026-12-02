import type {
  ActionCategory,
  AppSettings,
  BrowserElementMeta,
  PageInspection,
} from '../../shared/types';
import type { BrowserToolCall } from '../../shared/schemas';

export interface PolicyEvaluationContext {
  settings: AppSettings;
  toolCall: BrowserToolCall;
  currentPage?: PageInspection;
  targetElement?: BrowserElementMeta;
  now?: Date;
}

export interface PolicyDecision {
  allowed: boolean;
  category: ActionCategory;
  reason?: string;
  requiresUserAction?: boolean;
}

const SUBMIT_PATTERNS = [
  /(?:^|[^\p{L}])сдать(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])отправить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])завершить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])ответить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])подтвердить(?:$|[^\p{L}])/iu,
  /проверить ответы/iu,
  /сохранить и отправить/iu,
  /\bfinish\b/i,
  /\bsubmit\b/i,
  /\bsend\b/i,
  /\bcomplete test\b/i,
];

const DESTRUCTIVE_PATTERNS = [
  /(?:^|[^\p{L}])удалить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])стереть(?:$|[^\p{L}])/iu,
  /очистить навсегда/iu,
  /\bdelete\b/i,
  /\bremove account\b/i,
  /\bdestroy\b/i,
];

const PAYMENT_PATTERNS = [
  /(?:^|[^\p{L}])оплат(?:ить|а)(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])купить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])подписк[ауи](?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])пополнить(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])списать(?:$|[^\p{L}])/iu,
  /\bpay\b/i,
  /\bcheckout\b/i,
];

const ACCOUNT_CHANGE_PATTERNS = [
  /сменить пароль/iu,
  /изменить пароль/iu,
  /удалить аккаунт/iu,
  /выйти из всех/iu,
  /изменить телефон/iu,
  /изменить почту/iu,
  /\bchange password\b/i,
];

const AUTH_PATTERNS = [
  /(?:^|[^\p{L}])войти(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])логин(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])пароль(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])смс(?:$|[^\p{L}])/iu,
  /(?:^|[^\p{L}])капча(?:$|[^\p{L}])/iu,
  /\bcaptcha\b/i,
  /\bsign in\b/i,
  /\blog in\b/i,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function getElementLabel(el?: BrowserElementMeta, fallbackDesc?: string): string {
  if (!el) return fallbackDesc ?? '';
  return [el.text, el.ariaLabel, el.placeholder, el.name, el.selector, fallbackDesc ?? '']
    .filter(Boolean)
    .join(' ');
}

function isWithinAllowedHours(startHHMM: string, endHHMM: string, now: Date): boolean {
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  if ([sh, sm, eh, em].some((n) => Number.isNaN(n))) return true;
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  if (startMinutes <= endMinutes) {
    return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
  }
  // Wraps across midnight
  return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
}

function isSiteAllowed(domain: string, allowedSites: string[]): boolean {
  if (!allowedSites || allowedSites.length === 0) return true;
  const normalizedDomain = domain.toLowerCase().replace(/^www\./, '');
  return allowedSites.some((site) => {
    const clean = site.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (!clean) return false;
    return normalizedDomain === clean || normalizedDomain.endsWith(`.${clean}`);
  });
}

export function classifyToolAction(
  toolCall: BrowserToolCall,
  targetElement?: BrowserElementMeta,
  currentPage?: PageInspection
): ActionCategory {
  switch (toolCall.tool) {
    case 'inspectPage':
    case 'listTabs':
    case 'screenshot':
    case 'scroll':
    case 'wait':
      return 'read';

    case 'navigate':
    case 'back':
    case 'forward':
    case 'reload':
    case 'switchTab':
    case 'newTab':
    case 'closeTab':
      return 'navigate';

    case 'type': {
      if (targetElement?.isPasswordLike) {
        return 'auth';
      }
      const label = getElementLabel(targetElement);
      if (matchesAny(label, AUTH_PATTERNS) && currentPage?.hasAuthWall) {
        return 'auth';
      }
      return 'input';
    }

    case 'click': {
      const label = getElementLabel(targetElement, toolCall.description);
      if (matchesAny(label, PAYMENT_PATTERNS)) {
        return 'payment';
      }
      if (matchesAny(label, ACCOUNT_CHANGE_PATTERNS)) {
        return 'account-change';
      }
      if (matchesAny(label, DESTRUCTIVE_PATTERNS)) {
        return 'destructive';
      }
      if (currentPage?.hasAuthWall || currentPage?.hasCaptcha || currentPage?.hasSmsOr2FA) {
        return 'auth';
      }
      if (targetElement?.isSubmitLike || matchesAny(label, SUBMIT_PATTERNS)) {
        return 'submit';
      }
      return 'navigate';
    }
  }
}

export function evaluatePolicy(ctx: PolicyEvaluationContext): PolicyDecision {
  const { settings, toolCall, currentPage, targetElement } = ctx;
  const now = ctx.now ?? new Date();
  const category = classifyToolAction(toolCall, targetElement, currentPage);

  // Absolute blocks regardless of Safe or Autonomous mode
  if (currentPage?.hasCaptcha || currentPage?.hasSmsOr2FA) {
    if (category !== 'read') {
      return {
        allowed: false,
        category: 'auth',
        requiresUserAction: true,
        reason: 'Обнаружена CAPTCHA, SMS-код или 2FA. Пройдите проверку вручную во встроенном браузере.',
      };
    }
  }

  if (category === 'auth') {
    return {
      allowed: false,
      category,
      requiresUserAction: true,
      reason: 'Вход в аккаунт, ввод пароля или кода подтверждения выполняются только пользователем вручную.',
    };
  }

  if (category === 'payment') {
    return {
      allowed: false,
      category,
      reason: 'Операции оплаты и подтверждения покупок заблокированы политикой безопасности.',
    };
  }

  if (category === 'account-change') {
    return {
      allowed: false,
      category,
      reason: 'Изменение настроек аккаунта и паролей заблокировано политикой безопасности.',
    };
  }

  if (category === 'destructive') {
    return {
      allowed: false,
      category,
      reason: 'Удаление данных и необратимые операции заблокированы политикой безопасности.',
    };
  }

  // Safe mode (default): never allows submit
  if (settings.mode === 'safe') {
    if (category === 'submit') {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason:
          'Включён Безопасный режим: ИИ может заполнить ответы, но не может нажимать «Сдать», «Отправить» или «Завершить». Проверьте ответы и отправьте вручную.',
      };
    }
    return { allowed: true, category };
  }

  // Autonomous mode checks
  const perms = settings.autonomousPermissions;

  if (category === 'submit') {
    if (!perms.allowAutoSubmit) {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason:
          'В Автономном режиме отключена опция «Разрешить автоматическую сдачу». Включите её в Настройках или отправьте ответ вручную.',
      };
    }

    if (currentPage?.domain && !isSiteAllowed(currentPage.domain, perms.allowedSites)) {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason: `Сайт ${currentPage.domain} не входит в список разрешённых для автосдачи в Автономном режиме.`,
      };
    }

    if (
      perms.allowedSubjects.length > 0 &&
      currentPage?.detectedSubject &&
      !perms.allowedSubjects.some(
        (s) => s.toLowerCase().trim() === currentPage.detectedSubject?.toLowerCase().trim()
      )
    ) {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason: `Предмет «${currentPage.detectedSubject}» не входит в разрешённый список для автосдачи.`,
      };
    }

    if (
      perms.allowedHoursEnabled &&
      !isWithinAllowedHours(perms.allowedHoursStart, perms.allowedHoursEnd, now)
    ) {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason: `Автосдача разрешена только в интервале ${perms.allowedHoursStart}–${perms.allowedHoursEnd}.`,
      };
    }

    if (perms.confirmAssessments && currentPage?.isAssessmentPage) {
      return {
        allowed: false,
        category,
        requiresUserAction: true,
        reason:
          'Обнаружена контрольная, проверочная или итоговая работа. По настройке безопасности требуется подтверждение пользователя перед отправкой.',
      };
    }
  }

  return { allowed: true, category };
}
