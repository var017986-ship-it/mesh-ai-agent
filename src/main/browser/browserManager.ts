import crypto from 'node:crypto';
import { BrowserWindow, Menu, WebContentsView, clipboard, session, shell } from 'electron';
import type {
  BrowserBounds,
  BrowserElementMeta,
  BrowserTabInfo,
  PageInspection,
} from '../../shared/types';
import { isAllowedBrowserUrl, redactSecrets, resolveOmniboxInput } from '../../shared/redact';
import {
  isMeshHost,
  MESH_DOM_EXTRACTOR_SCRIPT,
  normalizeMeshPageData,
  type RawMeshPageData,
} from '../mesh/meshAdapter';
import {
  fetchFullMeshSnapshot,
  isBlockedRawApiUrl,
  isMeshIntermediateLaunchUrl,
  MOS_USER_AGENT,
  readMeshSessionAuth,
  resolveMaterialLaunchUrl,
} from '../mesh/meshApiClient';
import type { MeshSnapshot } from '../../shared/types';

export const MESH_PARTITION = 'persist:mesh-user-profile';
export const MESH_HOME_URL = 'https://school.mos.ru';

interface ManagedTab {
  id: string;
  view: WebContentsView;
  title: string;
  url: string;
  loading: boolean;
  favicon: string | null;
  errorText: string | null;
  zoomFactor: number;
}

const INSPECT_PAGE_SCRIPT = `(() => {
  const MAX_TEXT = 8000;
  const MAX_ELEMENTS = 100;
  const url = window.location.href;
  const title = document.title || '';
  const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, MAX_TEXT);

  const hasCaptcha = Boolean(
    document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="smartcaptcha"], iframe[src*="turnstile"], [class*="captcha" i], #captcha')
  );
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const hasSmsOr2FA = Boolean(
    document.querySelector('input[autocomplete="one-time-code"], input[name*="sms" i], input[name*="otp" i], input[placeholder*="код из смс" i]') ||
    /(введите код из смс|код подтверждения|двухфакторн)/i.test(bodyText)
  );
  const hasAuthWall = Boolean(
    /login\\.mos\\.ru|esia\\.gosuslugi/i.test(window.location.hostname) ||
    (hasPasswordInput && /(войти|авторизац|вход в систему|логин)/i.test(bodyText))
  );
  const isAssessmentPage = /(контрольная работа|проверочная работа|итоговая работа|диагностическая работа|аттестация|экзамен|тест на оценку)/i.test(title + ' ' + bodyText.slice(0, 2000));

  const subjectMatch = (title + ' ' + bodyText.slice(0, 1200)).match(
    /(Математика|Алгебра|Геометрия|Русский язык|Литература|Английский язык|Физика|Химия|Биология|История|Обществознание|География|Информатика)/i
  );

  // Clean old markers
  document.querySelectorAll('[data-mesh-agent-idx]').forEach((n) => n.removeAttribute('data-mesh-agent-idx'));

  const nodes = Array.from(
    document.querySelectorAll(
      'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="textbox"], [contenteditable="true"], .mq-editable-field, math-field, [class*="mq-editable" i], [class*="math-input" i], [class*="math-field" i], [class*="answer-input" i]'
    )
  );

  const elements = [];
  const seen = new Set();
  let idx = 0;

  for (const el of nodes) {
    if (elements.length >= MAX_ELEMENTS) break;
    let target = el;
    let isMathInput = target.matches(
      '.mq-editable-field, math-field, [class*="mq-editable" i], [class*="math-input" i], [class*="math-field" i], [class*="answer-input" i]'
    );
    let rect = target.getBoundingClientRect();
    let style = window.getComputedStyle(target);
    const rawTag = target.tagName.toLowerCase();
    const rawType = (target.getAttribute('type') || '').toLowerCase();
    const rawDisabled = Boolean(target.disabled || target.getAttribute('aria-disabled') === 'true');

    if (rect.width < 4 || rect.height < 4 || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      if ((rawTag === 'input' || rawTag === 'textarea') && rawType !== 'hidden' && !rawDisabled) {
        const host =
          target.closest(
            '.mq-editable-field, math-field, [class*="mq-editable" i], [class*="math-input" i], [class*="math-field" i], [class*="answer-input" i], [class*="input" i], [class*="field" i]'
          ) || target.parentElement?.parentElement;
        if (host && host !== document.body && host !== document.documentElement) {
          const hRect = host.getBoundingClientRect();
          const hStyle = window.getComputedStyle(host);
          if (
            hRect.width >= 16 &&
            hRect.height >= 16 &&
            hRect.width <= 700 &&
            hRect.height <= 240 &&
            hStyle.display !== 'none' &&
            hStyle.visibility !== 'hidden' &&
            hStyle.opacity !== '0'
          ) {
            target = host;
            rect = hRect;
            style = hStyle;
            isMathInput = true;
          } else {
            continue;
          }
        } else {
          continue;
        }
      } else {
        continue;
      }
    }

    if (seen.has(target)) continue;
    seen.add(target);

    const tag = target.tagName.toLowerCase();
    let type = (target.getAttribute('type') || '').toLowerCase();
    let role = (target.getAttribute('role') || '').toLowerCase();
    if (isMathInput) {
      role = role || 'textbox';
      type = type || 'math-input';
    }
    const text = String(target.innerText || target.textContent || target.value || '')
      .replace(/\\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const ariaLabel = String(target.getAttribute('aria-label') || '').trim().slice(0, 120);
    let placeholder = String(target.getAttribute('placeholder') || '').trim().slice(0, 120);
    if (isMathInput && !placeholder && !ariaLabel) {
      placeholder = 'Поле математического ответа';
    }
    const name = String(target.getAttribute('name') || '').trim().slice(0, 80);
    const href = tag === 'a' ? String(target.getAttribute('href') || '').slice(0, 200) : '';
    const disabled = Boolean(target.disabled || target.getAttribute('aria-disabled') === 'true');
    const isPasswordLike = type === 'password' || /password|пароль|otp|sms|code/i.test(name + ' ' + placeholder + ' ' + ariaLabel);
    const combinedLabel = (text + ' ' + ariaLabel + ' ' + name).toLowerCase();
    const isSubmitLike =
      type === 'submit' ||
      /(сдать|отправить|завершить|ответить|подтвердить|проверить ответы|submit|finish)/i.test(combinedLabel);

    target.setAttribute('data-mesh-agent-idx', String(idx));

    elements.push({
      index: idx,
      tag,
      type,
      role,
      text: isPasswordLike ? '[PASSWORD_FIELD]' : text,
      ariaLabel,
      placeholder,
      name,
      href,
      selector: '[data-mesh-agent-idx="' + idx + '"]',
      isSubmitLike,
      isPasswordLike,
      disabled
    });
    idx++;
  }

  return {
    url,
    domain: window.location.hostname,
    title,
    visibleText: bodyText,
    elements,
    hasCaptcha,
    hasAuthWall,
    hasSmsOr2FA,
    isAssessmentPage,
    detectedSubject: subjectMatch ? subjectMatch[1] : undefined
  };
})()`;

export class BrowserManager {
  private mainWindow: BrowserWindow | null = null;
  private readonly tabs = new Map<string, ManagedTab>();
  private activeTabId: string | null = null;
  private mountedTabId: string | null = null;
  private visible = false;
  private bounds: BrowserBounds = { x: 0, y: 0, width: 0, height: 0 };
  private onTabsChanged?: (tabs: BrowserTabInfo[]) => void;
  private onMeshPageSettled?: () => void;
  private onFindResult?: (res: { activeMatchOrdinal: number; matches: number }) => void;
  private onShortcut?: (action: 'focus-url' | 'toggle-find') => void;
  private meshSyncDebounce: NodeJS.Timeout | null = null;
  private sessionConfigured = false;

  setListeners(
    onTabsChanged: (tabs: BrowserTabInfo[]) => void,
    onMeshPageSettled?: () => void,
    onFindResult?: (res: { activeMatchOrdinal: number; matches: number }) => void,
    onShortcut?: (action: 'focus-url' | 'toggle-find') => void
  ): void {
    this.onTabsChanged = onTabsChanged;
    this.onMeshPageSettled = onMeshPageSettled;
    this.onFindResult = onFindResult;
    this.onShortcut = onShortcut;
  }

  private async cleanupLegacyMirroredCookies(ses: Electron.Session): Promise<void> {
    try {
      const auth = await readMeshSessionAuth(ses);
      const uchebnikCookies = await ses.cookies.get({ url: 'https://uchebnik.mos.ru' });
      const legacyNames = new Set([
        'aupd_token',
        'auth_token',
        'aupd_current_role',
        'profile_id',
        'student_id',
      ]);
      for (const c of uchebnikCookies) {
        if ((c.domain ?? '').toLowerCase() === 'uchebnik.mos.ru' && legacyNames.has(c.name)) {
          try {
            await ses.cookies.remove('https://uchebnik.mos.ru', c.name);
          } catch {
            // ignore cookie removal errors
          }
        }
      }
      if (auth.token) {
        const schoolCookies = await ses.cookies.get({ url: 'https://school.mos.ru' });
        for (const c of schoolCookies) {
          if (
            (c.domain ?? '').toLowerCase() === 'school.mos.ru' &&
            c.name === 'auth_token' &&
            c.value === auth.token
          ) {
            try {
              await ses.cookies.remove('https://school.mos.ru', 'auth_token');
            } catch {
              // ignore cookie removal errors
            }
          }
        }
      }
    } catch {
      // ignore cookie cleanup errors
    }
  }

  private scheduleAutoMeshSync(url: string): void {
    if (!this.onMeshPageSettled || !isMeshHost(url)) return;
    if (this.meshSyncDebounce) {
      clearTimeout(this.meshSyncDebounce);
    }
    this.meshSyncDebounce = setTimeout(() => {
      this.meshSyncDebounce = null;
      this.onMeshPageSettled?.();
    }, 900);
  }

  attachWindow(win: BrowserWindow): void {
    this.mainWindow = win;
    const ses = session.fromPartition(MESH_PARTITION);
    if (!this.sessionConfigured) {
      this.sessionConfigured = true;
      ses.setUserAgent(MOS_USER_AGENT);
      ses.setPermissionRequestHandler((_wc, permission, callback) => {
        // Allow basic web permissions only if safe; deny dangerous ones by default
        const allowed = new Set(['clipboard-read', 'fullscreen']);
        callback(allowed.has(permission));
      });
      void this.cleanupLegacyMirroredCookies(ses);
    }

    if (this.tabs.size === 0) {
      this.createTab(MESH_HOME_URL, true);
    } else {
      this.syncViewAttachment();
    }
  }

  detachWindow(): void {
    this.unmountCurrentView();
    this.mainWindow = null;
  }

  destroyAll(): void {
    if (this.meshSyncDebounce) {
      clearTimeout(this.meshSyncDebounce);
      this.meshSyncDebounce = null;
    }
    this.unmountCurrentView();
    for (const tab of this.tabs.values()) {
      try {
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      } catch {
        // ignore
      }
    }
    this.tabs.clear();
    this.activeTabId = null;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.syncViewAttachment();
  }

  setBounds(bounds: BrowserBounds): void {
    this.bounds = bounds;
    this.syncViewAttachment();
  }

  reapplyBounds(): void {
    this.syncViewAttachment();
  }

  private unmountCurrentView(): void {
    if (!this.mainWindow || !this.mountedTabId) return;
    const tab = this.tabs.get(this.mountedTabId);
    if (tab) {
      try {
        this.mainWindow.contentView.removeChildView(tab.view);
      } catch {
        // already detached
      }
    }
    this.mountedTabId = null;
  }

  private syncViewAttachment(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return;

    if (!this.visible || this.bounds.width < 20 || this.bounds.height < 20 || !this.activeTabId) {
      this.unmountCurrentView();
      return;
    }

    const activeTab = this.tabs.get(this.activeTabId);
    if (!activeTab) {
      this.unmountCurrentView();
      return;
    }

    if (this.mountedTabId && this.mountedTabId !== this.activeTabId) {
      this.unmountCurrentView();
    }

    if (this.mountedTabId !== this.activeTabId) {
      this.mainWindow.contentView.addChildView(activeTab.view);
      this.mountedTabId = this.activeTabId;
    }

    activeTab.view.setBounds({
      x: Math.round(this.bounds.x),
      y: Math.round(this.bounds.y),
      width: Math.round(this.bounds.width),
      height: Math.round(this.bounds.height),
    });
  }

  createTab(
    initialUrl = MESH_HOME_URL,
    activate = true,
    loadOptions?: Electron.LoadURLOptions
  ): BrowserTabInfo {
    const check = isAllowedBrowserUrl(initialUrl);
    const safeUrl = check.ok && check.normalized ? check.normalized : MESH_HOME_URL;

    const view = new WebContentsView({
      webPreferences: {
        partition: MESH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });

    const tab = this.registerManagedTab(view, safeUrl, activate);

    void view.webContents.loadURL(safeUrl, loadOptions).catch(() => {
      tab.loading = false;
      this.emitTabs();
    });

    return this.toTabInfo(tab);
  }

  private registerManagedTab(view: WebContentsView, initialUrl: string, activate: boolean): ManagedTab {
    const id = `tab_${crypto.randomUUID().slice(0, 8)}`;

    const tab: ManagedTab = {
      id,
      view,
      title: 'Новая вкладка',
      url: initialUrl,
      loading: true,
      favicon: null,
      errorText: null,
      zoomFactor: 1,
    };

    const wc = view.webContents;

    // Adopt target="_blank" and async window.open() popups natively as WebContentsView tabs,
    // preserving window.opener, Referer, POST body, and single-use SSO/LRS tokens
    wc.setWindowOpenHandler((details) => {
      const targetUrl = (details.url || '').trim();
      if (targetUrl && targetUrl !== 'about:blank') {
        const verdict = isAllowedBrowserUrl(targetUrl);
        if (!verdict.ok) {
          return { action: 'deny' };
        }
      }
      return {
        action: 'allow',
        outlivesOpener: true,
        createWindow: (options) => {
          const childView = new WebContentsView(
            options as unknown as Electron.WebContentsViewConstructorOptions
          );
          this.registerManagedTab(childView, targetUrl || 'about:blank', true);
          return childView.webContents;
        },
      };
    });

    // Block dangerous protocols on navigation
    wc.on('will-navigate', (event, url) => {
      const verdict = isAllowedBrowserUrl(url);
      if (!verdict.ok) {
        event.preventDefault();
      }
    });

    wc.on('did-start-loading', () => {
      tab.loading = true;
      tab.errorText = null;
      this.emitTabs();
    });

    wc.on('did-fail-load', (_e, errorCode, errorDescription, _validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        tab.loading = false;
        tab.errorText = errorDescription || `Ошибка загрузки (${errorCode})`;
        this.emitTabs();
      }
    });

    wc.on('did-stop-loading', () => {
      tab.loading = false;
      tab.url = wc.getURL() || tab.url;
      tab.title = wc.getTitle() || tab.url;
      this.emitTabs();
      this.scheduleAutoMeshSync(tab.url);
    });

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title || tab.url;
      this.emitTabs();
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons[0] ?? null;
      this.emitTabs();
    });

    wc.on('found-in-page', (_e, result) => {
      this.onFindResult?.({
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
      });
    });

    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const ctrl = input.control || input.meta;
      const key = input.key.toLowerCase();

      if (input.key === 'F5' || (ctrl && key === 'r')) {
        event.preventDefault();
        wc.reload();
      } else if (ctrl && key === 't') {
        event.preventDefault();
        this.createTab(MESH_HOME_URL, true);
      } else if (ctrl && key === 'w') {
        event.preventDefault();
        this.closeTab(tab.id);
      } else if (ctrl && key === 'l') {
        event.preventDefault();
        this.onShortcut?.('focus-url');
      } else if (ctrl && key === 'f') {
        event.preventDefault();
        this.onShortcut?.('toggle-find');
      } else if (input.alt && input.key === 'ArrowLeft') {
        event.preventDefault();
        if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      } else if (input.alt && input.key === 'ArrowRight') {
        event.preventDefault();
        if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      } else if (ctrl && (key === '=' || key === '+')) {
        event.preventDefault();
        void this.setZoom(Math.min(2.0, Number((tab.zoomFactor + 0.1).toFixed(2))));
      } else if (ctrl && key === '-') {
        event.preventDefault();
        void this.setZoom(Math.max(0.5, Number((tab.zoomFactor - 0.1).toFixed(2))));
      } else if (ctrl && key === '0') {
        event.preventDefault();
        void this.setZoom(1.0);
      }
    });

    wc.on('context-menu', (_e, params) => {
      const template: Electron.MenuItemConstructorOptions[] = [
        {
          label: 'Назад',
          enabled: wc.navigationHistory.canGoBack(),
          click: () => wc.navigationHistory.goBack(),
        },
        {
          label: 'Вперёд',
          enabled: wc.navigationHistory.canGoForward(),
          click: () => wc.navigationHistory.goForward(),
        },
        {
          label: 'Перезагрузить',
          click: () => wc.reload(),
        },
        { type: 'separator' },
      ];

      if (params.linkURL && isAllowedBrowserUrl(params.linkURL).ok) {
        template.push(
          {
            label: 'Открыть ссылку в новой вкладке',
            click: () => this.createTab(params.linkURL, true),
          },
          {
            label: 'Копировать адрес ссылки',
            click: () => clipboard.writeText(params.linkURL),
          },
          { type: 'separator' }
        );
      }

      if (params.isEditable) {
        template.push(
          { label: 'Вырезать', role: 'cut', enabled: params.editFlags.canCut },
          { label: 'Копировать', role: 'copy', enabled: params.editFlags.canCopy },
          { label: 'Вставить', role: 'paste', enabled: params.editFlags.canPaste },
          { label: 'Выделить всё', role: 'selectAll' }
        );
      } else if (params.selectionText) {
        template.push({ label: 'Копировать', role: 'copy' });
      }

      template.push(
        { type: 'separator' },
        {
          label: 'Открыть в обычном браузере',
          click: () => void this.openExternal(tab.url),
        }
      );

      Menu.buildFromTemplate(template).popup({
        window: this.mainWindow ?? undefined,
      });
    });

    wc.on('did-navigate', (_e, url) => {
      tab.url = url;
      this.emitTabs();
      this.scheduleAutoMeshSync(url);
    });

    wc.on('did-navigate-in-page', (_e, url) => {
      tab.url = url;
      this.emitTabs();
      this.scheduleAutoMeshSync(url);
    });

    wc.on('destroyed', () => {
      if (!this.tabs.has(id)) return;
      if (this.mountedTabId === id) {
        this.mountedTabId = null;
      }
      this.tabs.delete(id);
      if (this.tabs.size === 0) {
        this.activeTabId = null;
        this.createTab(MESH_HOME_URL, true);
        return;
      }
      if (this.activeTabId === id) {
        this.activeTabId = Array.from(this.tabs.keys())[0] ?? null;
      }
      this.syncViewAttachment();
      this.emitTabs();
    });

    this.tabs.set(id, tab);
    if (activate || !this.activeTabId) {
      this.activeTabId = id;
    }

    this.syncViewAttachment();
    this.emitTabs();
    return tab;
  }

  closeTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;

    if (this.mountedTabId === tabId) {
      this.unmountCurrentView();
    }
    this.tabs.delete(tabId);
    try {
      if (!tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } catch {
      // ignore
    }

    if (this.tabs.size === 0) {
      this.activeTabId = null;
      this.createTab(MESH_HOME_URL, true);
      return;
    }

    if (this.activeTabId === tabId) {
      this.activeTabId = Array.from(this.tabs.keys())[0] ?? null;
    }
    this.syncViewAttachment();
    this.emitTabs();
  }

  switchTab(tabId: string): boolean {
    if (!this.tabs.has(tabId)) return false;
    this.activeTabId = tabId;
    this.syncViewAttachment();
    this.emitTabs();
    return true;
  }

  getTabs(): BrowserTabInfo[] {
    return Array.from(this.tabs.values()).map((t) => this.toTabInfo(t));
  }

  private toTabInfo(tab: ManagedTab): BrowserTabInfo {
    const wc = tab.view.webContents;
    const destroyed = wc.isDestroyed();
    const nav = destroyed ? null : wc.navigationHistory;
    return {
      id: tab.id,
      title: tab.title || tab.url,
      url: tab.url,
      active: tab.id === this.activeTabId,
      loading: tab.loading,
      canGoBack: nav ? nav.canGoBack() : false,
      canGoForward: nav ? nav.canGoForward() : false,
      isMesh: isMeshHost(tab.url),
      favicon: tab.favicon,
      errorText: tab.errorText,
      zoomFactor: tab.zoomFactor,
    };
  }

  private emitTabs(): void {
    this.onTabsChanged?.(this.getTabs());
  }

  private getActiveTab(): ManagedTab {
    if (!this.activeTabId || !this.tabs.has(this.activeTabId)) {
      this.createTab(MESH_HOME_URL, true);
    }
    return this.tabs.get(this.activeTabId!)!;
  }

  async navigate(rawUrl: string, tabId?: string): Promise<{ ok: boolean; url?: string; error?: string }> {
    const check = resolveOmniboxInput(rawUrl);
    if (!check.ok || !check.normalized) {
      return { ok: false, error: check.reason ?? 'Некорректный URL' };
    }
    if (tabId && this.tabs.has(tabId)) {
      this.switchTab(tabId);
    }
    const tab = this.getActiveTab();
    tab.errorText = null;
    try {
      await tab.view.webContents.loadURL(check.normalized);
      tab.url = tab.view.webContents.getURL();
      tab.title = tab.view.webContents.getTitle() || tab.url;
      this.emitTabs();
      return { ok: true, url: tab.url };
    } catch (err) {
      return { ok: false, error: `Не удалось открыть страницу: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  async setZoom(factor: number): Promise<{ zoomFactor: number }> {
    const clamped = Math.min(2.0, Math.max(0.5, Number(factor.toFixed(2))));
    const tab = this.getActiveTab();
    tab.zoomFactor = clamped;
    tab.view.webContents.setZoomFactor(clamped);
    this.emitTabs();
    return { zoomFactor: clamped };
  }

  findInPage(text: string, forward = true): void {
    const clean = text.trim();
    const tab = this.getActiveTab();
    if (!clean) {
      tab.view.webContents.stopFindInPage('clearSelection');
      this.onFindResult?.({ activeMatchOrdinal: 0, matches: 0 });
      return;
    }
    tab.view.webContents.findInPage(clean, { forward });
  }

  stopFindInPage(): void {
    const tab = this.getActiveTab();
    tab.view.webContents.stopFindInPage('clearSelection');
    this.onFindResult?.({ activeMatchOrdinal: 0, matches: 0 });
  }

  async openExternal(rawUrl?: string): Promise<{ ok: boolean }> {
    const target = rawUrl?.trim() || this.getActiveTab().url;
    const verdict = isAllowedBrowserUrl(target);
    if (!verdict.ok || !verdict.normalized) {
      return { ok: false };
    }
    await shell.openExternal(verdict.normalized);
    return { ok: true };
  }

  async goBack(): Promise<void> {
    const tab = this.getActiveTab();
    if (tab.view.webContents.navigationHistory.canGoBack()) {
      tab.view.webContents.navigationHistory.goBack();
    }
  }

  async goForward(): Promise<void> {
    const tab = this.getActiveTab();
    if (tab.view.webContents.navigationHistory.canGoForward()) {
      tab.view.webContents.navigationHistory.goForward();
    }
  }

  async reload(): Promise<void> {
    const tab = this.getActiveTab();
    tab.view.webContents.reload();
  }

  async openMeshLogin(): Promise<void> {
    await this.navigate(MESH_HOME_URL);
  }

  async clearSessionData(): Promise<void> {
    const ses = session.fromPartition(MESH_PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    await this.reload();
  }

  // --- Safe Agent Tools ---

  async inspectPage(): Promise<PageInspection> {
    const tab = this.getActiveTab();
    const wc = tab.view.webContents;
    const waitStart = Date.now();
    while (!wc.isDestroyed() && wc.isLoading() && Date.now() - waitStart < 2000) {
      await new Promise((r) => setTimeout(r, 120));
    }

    let raw: PageInspection | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (wc.isDestroyed()) break;
      try {
        raw = (await wc.executeJavaScript(INSPECT_PAGE_SCRIPT, true)) as PageInspection;
        break;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    }

    if (!raw) {
      const url = wc.isDestroyed() ? tab.url : wc.getURL() || tab.url;
      let domain = '';
      try {
        domain = new URL(url).hostname;
      } catch {
        domain = '';
      }
      return {
        url,
        domain,
        title: wc.isDestroyed() ? tab.title : wc.getTitle() || tab.title,
        visibleText: '',
        elements: [],
        hasCaptcha: false,
        hasAuthWall: false,
        hasSmsOr2FA: false,
        isAssessmentPage: false,
      };
    }

    return {
      ...raw,
      visibleText: redactSecrets(raw.visibleText || ''),
      elements: (raw.elements || []).map((el) => ({
        ...el,
        text: el.isPasswordLike ? '[PASSWORD_FIELD]' : redactSecrets(el.text || ''),
      })),
    };
  }

  async getElementMeta(elementIndex?: number, selector?: string): Promise<BrowserElementMeta | undefined> {
    const inspection = await this.inspectPage();
    if (typeof elementIndex === 'number') {
      return inspection.elements.find((e) => e.index === elementIndex);
    }
    if (selector) {
      return inspection.elements.find((e) => e.selector === selector);
    }
    return undefined;
  }

  async clickElement(elementIndex?: number, selector?: string): Promise<{ ok: boolean; detail: string }> {
    const tab = this.getActiveTab();
    const targetSelector =
      typeof elementIndex === 'number' ? `[data-mesh-agent-idx="${elementIndex}"]` : selector;
    if (!targetSelector) {
      return { ok: false, detail: 'Не указан elementIndex или selector для клика.' };
    }

    const script = `(async (sel) => {
      try {
        const el = document.querySelector(sel);
        if (!el) return { ok: false, detail: 'Элемент не найден на странице' };
        el.scrollIntoView({ behavior: 'instant', block: 'center' });
        const rect = el.getBoundingClientRect();
        const cx = Math.max(8, Math.min(window.innerWidth - 8, rect.left + rect.width / 2));
        const cy = Math.max(8, Math.min(window.innerHeight - 8, rect.top + rect.height / 2));
        const label = String(el.innerText || el.textContent || el.getAttribute('aria-label') || el.tagName || '').trim().slice(0, 42);

        // Visual AI cursor & highlight ring
        let cursor = document.getElementById('__mesh_ai_cursor__');
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.id = '__mesh_ai_cursor__';
          cursor.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;transition:transform 220ms cubic-bezier(0.22,1,0.36,1);transform:translate(20px,20px);';
          cursor.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 2px 6px rgba(37,99,235,0.85))"><path d="M4 2L20 11L12.5 13.5L9.5 21L4 2Z" fill="#3B82F6" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/></svg><div id="__mesh_ai_badge__" style="margin-left:16px;margin-top:-6px;padding:2px 8px;border-radius:999px;background:#1d4ed8;color:#fff;font:600 11px/1.3 sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.45);border:1px solid rgba(147,197,253,0.7);"></div>';
          document.documentElement.appendChild(cursor);
        }
        const badge = cursor.querySelector('#__mesh_ai_badge__');
        if (badge) badge.textContent = label ? 'ИИ: ' + label : 'ИИ кликает';
        cursor.style.opacity = '1';
        cursor.style.transform = 'translate(' + cx + 'px,' + cy + 'px)';

        let ring = document.getElementById('__mesh_ai_ring__');
        if (!ring) {
          ring = document.createElement('div');
          ring.id = '__mesh_ai_ring__';
          ring.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #60a5fa;border-radius:8px;box-shadow:0 0 0 4px rgba(59,130,246,0.28);transition:all 180ms ease;';
          document.documentElement.appendChild(ring);
        }
        ring.style.opacity = '1';
        ring.style.left = Math.max(0, rect.left - 3) + 'px';
        ring.style.top = Math.max(0, rect.top - 3) + 'px';
        ring.style.width = Math.max(12, rect.width + 6) + 'px';
        ring.style.height = Math.max(12, rect.height + 6) + 'px';

        await new Promise((r) => setTimeout(r, 240));

        // Click ripple animation
        const ripple = document.createElement('div');
        ripple.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #93c5fd;border-radius:999px;width:16px;height:16px;left:' + (cx - 8) + 'px;top:' + (cy - 8) + 'px;transition:transform 350ms ease,opacity 350ms ease;';
        document.documentElement.appendChild(ripple);
        requestAnimationFrame(() => {
          ripple.style.transform = 'scale(2.8)';
          ripple.style.opacity = '0';
        });
        setTimeout(() => ripple.remove(), 400);
        setTimeout(() => {
          const r = document.getElementById('__mesh_ai_ring__');
          if (r) r.style.opacity = '0';
        }, 1400);

        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        if (typeof el.click === 'function') {
          el.click();
        } else {
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy }));
        }
        const detailLabel = String(el.innerText || el.textContent || el.getAttribute('aria-label') || el.tagName || '').trim().slice(0, 80);
        return { ok: true, detail: 'Нажат элемент: ' + detailLabel };
      } catch (err) {
        return { ok: false, detail: 'Ошибка клика: ' + (err && err.message ? err.message : String(err)) };
      }
    })(${JSON.stringify(targetSelector)})`;

    try {
      return (await tab.view.webContents.executeJavaScript(script, true)) as { ok: boolean; detail: string };
    } catch (err) {
      return {
        ok: false,
        detail: `Не удалось выполнить клик: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async clearAiOverlay(): Promise<void> {
    const tab = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined;
    if (!tab) return;
    try {
      await tab.view.webContents.executeJavaScript(
        `['__mesh_ai_cursor__', '__mesh_ai_ring__'].forEach((id) => document.getElementById(id)?.remove());`,
        true
      );
    } catch {
      // ignore if page unloaded
    }
  }

  async typeText(
    text: string,
    elementIndex?: number,
    selector?: string,
    clearFirst = true
  ): Promise<{ ok: boolean; detail: string }> {
    const tab = this.getActiveTab();
    const targetSelector =
      typeof elementIndex === 'number' ? `[data-mesh-agent-idx="${elementIndex}"]` : selector;
    if (!targetSelector) {
      return { ok: false, detail: 'Не указан elementIndex или selector для ввода.' };
    }

    const script = `((sel, val, clear) => {
      try {
        const el = document.querySelector(sel);
        if (!el) return { ok: false, mode: 'error', detail: 'Поле ввода не найдено на странице' };
        if ((el.getAttribute('type') || '').toLowerCase() === 'password') {
          return { ok: false, mode: 'error', detail: 'Ввод в поле пароля запрещён политикой безопасности' };
        }

        const rect = el.getBoundingClientRect();
        const tag = el.tagName.toLowerCase();
        const isMathOrCustom =
          Boolean(el.isContentEditable) ||
          el.getAttribute('role') === 'textbox' ||
          el.matches('.mq-editable-field, math-field, [class*="mq-editable" i], [class*="math-input" i], [class*="math-field" i], [class*="answer-input" i]') ||
          Boolean(el.closest('.mq-editable-field, math-field, [class*="mq-editable" i]')) ||
          Boolean(el.querySelector('textarea, input:not([type="hidden"]), .mq-editable-field, math-field'));
        const isNativeInput =
          (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
          !el.closest('.mq-editable-field, math-field, [class*="mq-editable" i]') &&
          rect.width >= 4 &&
          rect.height >= 4;

        if (!isNativeInput && !isMathOrCustom) {
          return {
            ok: false,
            mode: 'error',
            detail:
              'Элемент <' +
              tag +
              '> — это кнопка/ссылка или не является полем ввода. Выберите поле ответа (textbox/math-input/input) или нажимайте кнопки виртуальной клавиатуры через click.',
          };
        }

        el.scrollIntoView({ behavior: 'instant', block: 'center' });
        const freshRect = el.getBoundingClientRect();
        const cx = Math.max(8, Math.min(window.innerWidth - 8, freshRect.left + freshRect.width / 2));
        const cy = Math.max(8, Math.min(window.innerHeight - 8, freshRect.top + freshRect.height / 2));

        let cursor = document.getElementById('__mesh_ai_cursor__');
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.id = '__mesh_ai_cursor__';
          cursor.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:2147483647;transition:transform 220ms cubic-bezier(0.22,1,0.36,1);';
          cursor.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" style="filter:drop-shadow(0 2px 6px rgba(37,99,235,0.85))"><path d="M4 2L20 11L12.5 13.5L9.5 21L4 2Z" fill="#3B82F6" stroke="#FFFFFF" stroke-width="1.8" stroke-linejoin="round"/></svg><div id="__mesh_ai_badge__" style="margin-left:16px;margin-top:-6px;padding:2px 8px;border-radius:999px;background:#1d4ed8;color:#fff;font:600 11px/1.3 sans-serif;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.45);border:1px solid rgba(147,197,253,0.7);"></div>';
          document.documentElement.appendChild(cursor);
        }
        const badge = cursor.querySelector('#__mesh_ai_badge__');
        if (badge) badge.textContent = 'ИИ печатает...';
        cursor.style.opacity = '1';
        cursor.style.transform = 'translate(' + cx + 'px,' + cy + 'px)';

        if (isNativeInput) {
          if (typeof el.focus === 'function') el.focus();
          const nextVal = clear ? val : ((el.value || '') + val);
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, nextVal);
          else el.value = nextVal;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, mode: 'native', detail: 'Текст введён в поле (' + val.length + ' симв.)' };
        }

        const innerInput = el.querySelector('textarea, input:not([type="hidden"])');
        if (typeof el.click === 'function') el.click();
        if (innerInput && typeof innerInput.focus === 'function') innerInput.focus();
        else if (typeof el.focus === 'function') el.focus();

        return { ok: true, mode: 'keyboard', cx: Math.round(cx), cy: Math.round(cy), detail: '' };
      } catch (err) {
        return {
          ok: false,
          mode: 'error',
          detail: 'Ошибка ввода текста: ' + (err && err.message ? err.message : String(err)),
        };
      }
    })(${JSON.stringify(targetSelector)}, ${JSON.stringify(text)}, ${JSON.stringify(clearFirst)})`;

    let prep: { ok: boolean; mode?: 'native' | 'keyboard' | 'error'; cx?: number; cy?: number; detail: string };
    try {
      prep = (await tab.view.webContents.executeJavaScript(script, true)) as {
        ok: boolean;
        mode?: 'native' | 'keyboard' | 'error';
        cx?: number;
        cy?: number;
        detail: string;
      };
    } catch (err) {
      return {
        ok: false,
        detail: `Не удалось выполнить ввод: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!prep.ok || prep.mode !== 'keyboard') {
      return { ok: Boolean(prep.ok), detail: prep.detail || 'Не удалось подготовить поле ввода.' };
    }

    const wc = tab.view.webContents;
    if (wc.isDestroyed()) {
      return { ok: false, detail: 'Вкладка браузера была закрыта.' };
    }

    try {
      wc.focus();
      const x = Math.max(4, Math.round(prep.cx ?? 40));
      const y = Math.max(4, Math.round(prep.cy ?? 40));
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 100));

      if (clearFirst) {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
        await new Promise((r) => setTimeout(r, 30));
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
        await new Promise((r) => setTimeout(r, 40));
      }

      for (const ch of text) {
        if (wc.isDestroyed()) break;
        if (ch === '\n') {
          wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
        } else if (/^[\x20-\x7e]$/.test(ch)) {
          wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
          wc.sendInputEvent({ type: 'char', keyCode: ch });
          wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
        } else {
          await wc.insertText(ch);
        }
        await new Promise((r) => setTimeout(r, 20));
      }

      return { ok: true, detail: `Текст введён с клавиатуры (${text.length} симв.)` };
    } catch (err) {
      return {
        ok: false,
        detail: `Ошибка клавиатурного ввода: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async scrollPage(direction: 'down' | 'up' | 'top' | 'bottom', amount = 600): Promise<{ ok: boolean; detail: string }> {
    const tab = this.getActiveTab();
    const script = `((dir, amt) => {
      if (dir === 'top') window.scrollTo({ top: 0, behavior: 'instant' });
      else if (dir === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
      else if (dir === 'up') window.scrollBy({ top: -amt, behavior: 'instant' });
      else window.scrollBy({ top: amt, behavior: 'instant' });
      return { ok: true, detail: 'Прокрутка выполнена: ' + dir + ' (y=' + Math.round(window.scrollY) + ')' };
    })(${JSON.stringify(direction)}, ${JSON.stringify(amount)})`;
    try {
      return (await tab.view.webContents.executeJavaScript(script, true)) as { ok: boolean; detail: string };
    } catch (err) {
      return {
        ok: false,
        detail: `Не удалось прокрутить страницу: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async captureScreenshot(): Promise<{ dataUrl: string; url: string; unavailableReason?: string }> {
    const tab = this.getActiveTab();
    const url = tab.view.webContents.getURL();
    if (!this.visible || !this.mountedTabId) {
      return {
        dataUrl: '',
        url,
        unavailableReason: 'Встроенный браузер сейчас скрыт или свёрнут. Используй inspectPage для чтения DOM.',
      };
    }
    try {
      const image = await tab.view.webContents.capturePage();
      if (image.isEmpty()) {
        return {
          dataUrl: '',
          url,
          unavailableReason: 'Поверхность браузера временно недоступна для снимка (используй inspectPage).',
        };
      }
      const resized = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image;
      const jpeg = resized.toJPEG(72);
      return {
        dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`,
        url,
      };
    } catch (err) {
      return {
        dataUrl: '',
        url,
        unavailableReason: `Не удалось снять скриншот (${err instanceof Error ? err.message : String(err)}). Используй inspectPage.`,
      };
    }
  }

  private findPreferredMeshTab(): ManagedTab {
    const all = Array.from(this.tabs.values());
    const active = this.activeTabId ? this.tabs.get(this.activeTabId) : undefined;
    if (active && isMeshHost(active.view.webContents.getURL())) {
      return active;
    }
    const diaryTab = all.find((t) => /school\.mos\.ru/i.test(t.view.webContents.getURL()));
    if (diaryTab) return diaryTab;
    const anyMesh = all.find((t) => isMeshHost(t.view.webContents.getURL()));
    if (anyMesh) return anyMesh;
    return this.getActiveTab();
  }

  async syncMeshSnapshot(previous: MeshSnapshot, targetSection?: string): Promise<MeshSnapshot> {
    const ses = session.fromPartition(MESH_PARTITION);

    // 1. Primary path: query real MESH REST API using the persistent browser session cookies
    if (targetSection !== 'textbooks') {
      try {
        const apiRes = await fetchFullMeshSnapshot(ses, previous);
        if (apiRes.snapshot) {
          return apiRes.snapshot;
        }
      } catch {
        // fall through to DOM sync fallback
      }
    }

    const tab = this.findPreferredMeshTab();
    const wc = tab.view.webContents;
    let currentUrl = wc.getURL();

    if (!isMeshHost(currentUrl)) {
      await wc.loadURL(targetSection === 'textbooks' ? 'https://uchebnik.mos.ru' : MESH_HOME_URL);
      await new Promise((r) => setTimeout(r, 1800));
      currentUrl = wc.getURL();
    }

    // Re-try API once after navigating to school.mos.ru
    if (targetSection !== 'textbooks' && isMeshHost(currentUrl)) {
      try {
        const apiRes = await fetchFullMeshSnapshot(ses, previous);
        if (apiRes.snapshot) {
          return apiRes.snapshot;
        }
      } catch {
        // continue with DOM fallback
      }
    }

    try {
      const raw = (await wc.executeJavaScript(
        MESH_DOM_EXTRACTOR_SCRIPT,
        true
      )) as RawMeshPageData;
      return normalizeMeshPageData(raw, previous);
    } catch (err) {
      return {
        ...previous,
        syncError: `Ошибка чтения страницы МЭШ: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async launchMaterial(
    params: {
      homeworkEntryId?: string;
      materialUuid?: string;
      selectedMode?: string;
      fallbackUrl?: string;
    },
    profileMeta?: { profileId?: string | null; profileRole?: string | null; studentId?: string | null }
  ): Promise<{ ok: boolean; url?: string; error?: string }> {
    const hwEid = (params.homeworkEntryId ?? '').trim();
    const matUuid = (params.materialUuid ?? '').trim();
    const rawFallback = (params.fallbackUrl ?? '').trim();
    const fallbackUrl = isBlockedRawApiUrl(rawFallback)
      ? `${MESH_HOME_URL}/diary/homeworks`
      : rawFallback;

    if (hwEid && matUuid && (!fallbackUrl || !fallbackUrl.includes('/exam/challenge/'))) {
      const ses = session.fromPartition(MESH_PARTITION);
      const resolved = await resolveMaterialLaunchUrl(ses, {
        homeworkEntryId: hwEid,
        materialUuid: matUuid,
        selectedMode: params.selectedMode,
        profileId: profileMeta?.profileId ?? undefined,
        profileType: profileMeta?.profileRole ?? 'student',
        studentId: profileMeta?.studentId ?? undefined,
      });
      if (resolved.ok && resolved.url && !isBlockedRawApiUrl(resolved.url)) {
        const tab = this.getActiveTab();
        tab.errorText = null;
        try {
          await tab.view.webContents.loadURL(resolved.url, {
            httpReferrer: `${MESH_HOME_URL}/diary/homeworks`,
          });
        } catch (err) {
          // Electron rejects loadURL with ERR_ABORTED (-3) when an SSO/launcher 302 redirect fires mid-load
          const msg = err instanceof Error ? err.message : String(err);
          if (!/ERR_ABORTED|-3\b/i.test(msg)) {
            await this.navigate(`${MESH_HOME_URL}/diary/homeworks`);
            return { ok: false, error: `Ошибка открытия ссылки запуска ЦДЗ: ${msg}` };
          }
        }

        const deadline = Date.now() + 16_000;
        let stableNonHopSince = 0;
        let stableErrorHopSince = 0;

        while (Date.now() < deadline) {
          const wc = tab.view.webContents;
          if (wc.isDestroyed()) break;
          const loading = wc.isLoading();
          const curUrl = wc.getURL() || '';
          const onIntermediateHop = isMeshIntermediateLaunchUrl(curUrl);

          if (loading) {
            stableNonHopSince = 0;
            stableErrorHopSince = 0;
          } else if (!onIntermediateHop && curUrl && curUrl !== 'about:blank') {
            if (!stableNonHopSince) stableNonHopSince = Date.now();
            if (Date.now() - stableNonHopSince >= 800) {
              break;
            }
          } else {
            stableNonHopSince = 0;
            if (!stableErrorHopSince) stableErrorHopSince = Date.now();
            // If stuck non-loading on an intermediate hop for >2.5s, check for terminal error text
            if (Date.now() - stableErrorHopSince >= 2500) {
              const snippet = (await wc
                .executeJavaScript(`(document.body?.innerText || '').trim().slice(0, 350)`, true)
                .catch(() => '')) as string;
              if (
                /^unauthorized$/i.test(snippet) ||
                /authentication_error|"status"\s*:\s*401|данный материал недоступен|ссылка.*недействит/i.test(snippet)
              ) {
                break;
              }
            }
          }
          await new Promise((r) => setTimeout(r, 250));
        }

        if (tab.view.webContents.isDestroyed()) {
          return { ok: false, error: 'Вкладка запуска ЦДЗ была закрыта.' };
        }

        tab.url = tab.view.webContents.getURL();
        tab.title = tab.view.webContents.getTitle() || tab.url;
        this.emitTabs();

        const bodyCheck = (await tab.view.webContents
          .executeJavaScript(`(document.body?.innerText || '').trim().slice(0, 350)`, true)
          .catch(() => '')) as string;
        const landedOnError =
          isBlockedRawApiUrl(tab.url) ||
          /^unauthorized$/i.test(bodyCheck) ||
          /authentication_error|"status"\s*:\s*401|данный материал недоступен|ссылка.*недействит/i.test(bodyCheck);

        if (landedOnError) {
          await this.navigate(`${MESH_HOME_URL}/diary/homeworks`);
          return {
            ok: false,
            error:
              'Прямая ссылка запуска ЦДЗ вернула ошибку доступа или /cms/. Открыт раздел «Задания» в дневнике МЭШ — нажмите «Перейти» на карточке задания.',
          };
        }
        return { ok: true, url: tab.url };
      }
      if (!fallbackUrl) {
        return resolved;
      }
    }

    if (fallbackUrl) {
      return await this.navigate(fallbackUrl);
    }
    return { ok: false, error: 'Не указана ссылка или идентификатор материала ЦДЗ.' };
  }
}
