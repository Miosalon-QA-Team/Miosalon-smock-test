import type { BrowserContext, Page } from '@playwright/test';
import type { CookieConfig, EnvKey, ResolvedEnv } from '../config/env';
import { installContextPopupSuppression } from './overlayGuards';

export interface CookieApplyOptions {
  /** Override cookie domain (useful for local mock server verification). */
  overrideDomain?: string;
  /** Override `secure` flag (e.g., `false` for plain HTTP localhost tests). */
  overrideSecure?: boolean;
}

export interface CaptchaDetectionResult {
  detected: boolean;
  selector?: string;
  matchedText?: string;
}

export interface CaptchaHandleOptions {
  /** Maximum milliseconds to wait for an unexpected CAPTCHA element to appear. */
  timeoutMs?: number;
  /** Optional hook replacing `page.pause()` in interactive verification tests. */
  onPause?: (detection: CaptchaDetectionResult) => Promise<void>;
}

/** Raised when an unbypassed CAPTCHA gate blocks automated progress. */
export class CaptchaBlockedError extends Error {
  readonly envKey: EnvKey;
  readonly currentUrl: string;
  readonly matchedSelector: string;

  constructor(envKey: EnvKey, currentUrl: string, matchedSelector: string, matchedText?: string) {
    const detail = matchedText ? ` (${matchedText})` : '';
    super(
      `[CAPTCHA BLOCKED][${envKey}] CAPTCHA gate detected on "${currentUrl}" via "${matchedSelector}"${detail}. ` +
        `Automated execution stopped cleanly. Verify pre-set cookie configuration or re-run headed with MANUAL_CAPTCHA_PAUSE=true.`
    );
    this.name = 'CaptchaBlockedError';
    this.envKey = envKey;
    this.currentUrl = currentUrl;
    this.matchedSelector = matchedSelector;
  }
}

const CAPTCHA_WIDGET_SELECTORS: readonly string[] = [
  'iframe[src*="recaptcha" i]',
  'iframe[src*="hcaptcha" i]',
  'iframe[src*="turnstile" i]',
  'iframe[title*="recaptcha" i]',
  'iframe[title*="captcha" i]',
  '[class*="captcha" i]:not(body):not(html)',
  '[id*="captcha" i]:not(body):not(html)',
  '[name*="captcha" i]',
];

const CAPTCHA_TEXT_PATTERN =
  /\b(invalid\s*captcha|verify\s+you\s+are\s+human|complete\s+(the\s+)?captcha|i\s+am\s+not\s+a\s+robot)\b/i;

/**
 * Pre-sets configured environment cookies (e.g. `SCP=1` or `scp=1`) onto a Playwright BrowserContext
 * prior to navigating to the application URL.
 */
export async function applyEnvCookies(
  context: BrowserContext,
  resolvedEnv: ResolvedEnv,
  options: CookieApplyOptions = {}
): Promise<CookieConfig[]> {
  const cookiesToApply: CookieConfig[] = resolvedEnv.cookies.map((cookie) => ({
    name: cookie.name,
    value: cookie.value,
    domain: options.overrideDomain ?? cookie.domain,
    path: cookie.path || '/',
    secure: options.overrideSecure ?? cookie.secure,
    httpOnly: cookie.httpOnly,
  }));

  if (cookiesToApply.length > 0) {
    await context.addCookies(cookiesToApply);
  }

  await installContextPopupSuppression(context);

  return cookiesToApply;
}

async function waitLocatorVisible(locator: ReturnType<Page['locator']>, timeoutMs: number): Promise<boolean> {
  if (timeoutMs <= 0) {
    return locator.isVisible().catch(() => false);
  }
  return locator
    .waitFor({ state: 'visible', timeout: timeoutMs })
    .then(() => true)
    .catch(() => false);
}

/**
 * Checks the current DOM for an unexpected CAPTCHA widget or error banner.
 * Resolves immediately once any visible CAPTCHA indicator is detected.
 */
export async function detectCaptcha(page: Page, timeoutMs = 1_000): Promise<CaptchaDetectionResult> {
  const textLocator = page.getByText(CAPTCHA_TEXT_PATTERN).locator('visible=true').first();

  const candidateChecks: Array<Promise<CaptchaDetectionResult>> = [
    ...CAPTCHA_WIDGET_SELECTORS.map(async (selector) => {
      const visible = await waitLocatorVisible(page.locator(selector).locator('visible=true').first(), timeoutMs);
      if (!visible) throw new Error('not-detected');
      return { detected: true, selector };
    }),
    (async () => {
      const visible = await waitLocatorVisible(textLocator, timeoutMs);
      if (!visible) throw new Error('not-detected');
      const rawText = (await textLocator.innerText().catch(() => '')).trim();
      if (!CAPTCHA_TEXT_PATTERN.test(rawText)) {
        throw new Error('not-detected');
      }
      return {
        detected: true,
        selector: `text~=${CAPTCHA_TEXT_PATTERN.source}`,
        matchedText: rawText.slice(0, 120) || undefined,
      };
    })(),
  ];

  return Promise.any(candidateChecks).catch(() => ({ detected: false }));
}

/**
 * Guards against unexpected CAPTCHA prompts without attempting programmatic solving or bypass.
 * If `MANUAL_CAPTCHA_PAUSE=true`, pauses execution so an operator can complete it manually in headed mode.
 */
export async function handleCaptchaIfPresent(
  page: Page,
  resolvedEnv: ResolvedEnv,
  options: CaptchaHandleOptions = {}
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 1_000;
  const detection = await detectCaptcha(page, timeoutMs);

  if (!detection.detected) {
    return;
  }

  const selector = detection.selector ?? 'captcha';
  if (resolvedEnv.manualCaptchaPause) {
    console.warn(
      `[CAPTCHA PAUSE][${resolvedEnv.key}] CAPTCHA prompt detected on "${page.url()}" (${selector}). ` +
        `Pausing for manual operator completion.`
    );
    if (options.onPause) {
      await options.onPause(detection);
    } else {
      await page.pause();
    }

    const postPause = await detectCaptcha(page, 500);
    if (!postPause.detected) {
      return;
    }
    throw new CaptchaBlockedError(
      resolvedEnv.key,
      page.url(),
      postPause.selector ?? selector,
      postPause.matchedText
    );
  }

  throw new CaptchaBlockedError(resolvedEnv.key, page.url(), selector, detection.matchedText);
}
