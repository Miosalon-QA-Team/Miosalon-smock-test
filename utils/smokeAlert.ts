import fs from 'fs';
import path from 'path';
import type { Page, TestInfo } from '@playwright/test';
import { env as defaultResolvedEnv, type EnvKey, type ResolvedEnv } from '../config/env';

export type SmokeRuleId = '1.A.1' | '1.A.2' | '1.B.1' | '2.A.1' | '2.B.1' | '2.C.1';

export interface SmokeRuleDefinition {
  id: SmokeRuleId;
  screen: string;
  description: string;
  alertOn: string;
}

export interface SmokeAlertPayload {
  ruleId: SmokeRuleId;
  screen: string;
  description: string;
  alertOn: string;
  env: EnvKey;
  envName: string;
  baseUrl: string;
  currentUrl: string;
  testTitle: string;
  timestamp: string;
  errorMessage: string;
  screenshotPath: string;
  latestScreenshotPath: string;
  alertFilePath: string;
}

export interface AssertSmokeRuleOptions {
  /** Override alert directory (defaults to `alerts/<env>`). */
  alertsDir?: string;
  /** Override `ALERT_WEBHOOK_URL` for Slack/Teams/HTTP JSON alert delivery. */
  webhookUrl?: string;
  /** Timeout in milliseconds for webhook POST requests (default: 5000). */
  webhookTimeoutMs?: number;
  /** Capture full-page screenshot on alert (default: true). */
  fullPageScreenshot?: boolean;
  /** Resolved environment override (defaults to singleton `env` from config/env.ts). */
  resolvedEnv?: ResolvedEnv;
  /** Optional custom callback invoked whenever a smoke rule triggers an alert. */
  onAlert?: (payload: SmokeAlertPayload) => void | Promise<void>;
}

export type SmokeRuleAssertFn = <T>(
  ruleId: SmokeRuleId,
  checkFn: () => Promise<T> | T,
  options?: Omit<AssertSmokeRuleOptions, 'resolvedEnv'>
) => Promise<T>;

/** Error thrown when a mandatory smoke alert rule fails, carrying alert metadata and screenshot paths. */
export class SmokeRuleViolationError extends Error {
  readonly payload: SmokeAlertPayload;
  readonly causeError: unknown;

  constructor(payload: SmokeAlertPayload, causeError: unknown) {
    super(
      `[Smoke Rule ${payload.ruleId} FAILED][${payload.envName}] ${payload.screen}: ${payload.errorMessage} ` +
        `(Screenshot: ${payload.screenshotPath})`
    );
    this.name = 'SmokeRuleViolationError';
    this.payload = payload;
    this.causeError = causeError;
  }
}

/** Resolves the validation rule metadata for a rule ID from `environments.json`. */
export function getSmokeRuleDefinition(resolvedEnv: ResolvedEnv, ruleId: SmokeRuleId): SmokeRuleDefinition {
  const match = resolvedEnv.validationRules.find((rule) => rule.id === ruleId);
  if (!match) {
    throw new Error(`Unknown smoke validation rule "${ruleId}". Check config/environments.json validationRules.`);
  }
  return {
    id: ruleId,
    screen: match.screen,
    description: match.description,
    alertOn: match.alertOn,
  };
}

/** Returns the default alert artifact folder `alerts/<env>` for a given environment. */
export function getDefaultAlertsDir(envKey: EnvKey): string {
  return path.resolve(process.cwd(), 'alerts', envKey);
}

function formatSafeTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

async function captureAlertScreenshot(
  page: Page,
  timestampedPath: string,
  latestPath: string,
  fullPage: boolean
): Promise<boolean> {
  if (page.isClosed()) {
    return false;
  }

  try {
    await page.screenshot({ path: timestampedPath, fullPage });
    fs.copyFileSync(timestampedPath, latestPath);
    return true;
  } catch (screenshotErr) {
    console.warn(`[SMOKE ALERT] Failed to capture screenshot: ${extractErrorMessage(screenshotErr)}`);
    return false;
  }
}

async function dispatchWebhookAlert(
  webhookUrl: string,
  payload: SmokeAlertPayload,
  timeoutMs: number
): Promise<void> {
  const body = {
    text: `[SMOKE ALERT][${payload.envName}] Rule ${payload.ruleId} failed on ${payload.screen}: ${payload.errorMessage}`,
    ...payload,
  };

  try {
    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      console.warn(`[SMOKE ALERT] Webhook responded with HTTP ${response.status} (${response.statusText}).`);
    }
  } catch (webhookErr) {
    console.warn(`[SMOKE ALERT] Webhook delivery failed: ${extractErrorMessage(webhookErr)}`);
  }
}

/**
 * Executes a smoke checkpoint (`1.A.1`–`2.C.1`). If `checkFn` throws, immediately captures a
 * timestamped screenshot (`alerts/<env>/<ruleId>-<ts>.png` + `alerts/<env>/<ruleId>.png`), writes
 * structured JSON alert evidence, attaches both to the Playwright HTML report, and invokes notifiers.
 */
export async function assertSmokeRule<T>(
  page: Page,
  testInfo: TestInfo,
  ruleId: SmokeRuleId,
  checkFn: () => Promise<T> | T,
  options: AssertSmokeRuleOptions = {}
): Promise<T> {
  const resolvedEnv = options.resolvedEnv ?? defaultResolvedEnv;
  const rule = getSmokeRuleDefinition(resolvedEnv, ruleId);

  try {
    return await checkFn();
  } catch (err) {
    const now = new Date();
    const safeTs = formatSafeTimestamp(now);
    const alertsDir = options.alertsDir ?? getDefaultAlertsDir(resolvedEnv.key);
    fs.mkdirSync(alertsDir, { recursive: true });

    const screenshotPath = path.join(alertsDir, `${ruleId}-${safeTs}.png`);
    const latestScreenshotPath = path.join(alertsDir, `${ruleId}.png`);
    const alertFilePath = path.join(alertsDir, `${ruleId}-${safeTs}.json`);

    const screenshotSaved = await captureAlertScreenshot(
      page,
      screenshotPath,
      latestScreenshotPath,
      options.fullPageScreenshot ?? true
    );

    const payload: SmokeAlertPayload = {
      ruleId,
      screen: rule.screen,
      description: rule.description,
      alertOn: rule.alertOn,
      env: resolvedEnv.key,
      envName: resolvedEnv.name,
      baseUrl: resolvedEnv.baseUrl,
      currentUrl: page.isClosed() ? '(page closed)' : page.url(),
      testTitle: testInfo.title,
      timestamp: now.toISOString(),
      errorMessage: extractErrorMessage(err),
      screenshotPath: screenshotSaved ? screenshotPath : '',
      latestScreenshotPath: screenshotSaved ? latestScreenshotPath : '',
      alertFilePath,
    };

    fs.writeFileSync(alertFilePath, JSON.stringify(payload, null, 2), 'utf-8');

    if (screenshotSaved && fs.existsSync(screenshotPath)) {
      await testInfo.attach(`smoke-alert-${ruleId}.png`, {
        path: screenshotPath,
        contentType: 'image/png',
      });
    }
    await testInfo.attach(`smoke-alert-${ruleId}.json`, {
      body: Buffer.from(JSON.stringify(payload, null, 2), 'utf-8'),
      contentType: 'application/json',
    });

    console.error(`[SMOKE ALERT] ${JSON.stringify(payload, null, 2)}`);

    if (options.onAlert) {
      try {
        await options.onAlert(payload);
      } catch (hookErr) {
        console.warn(`[SMOKE ALERT] Custom onAlert hook failed: ${extractErrorMessage(hookErr)}`);
      }
    }

    const webhookUrl = (options.webhookUrl ?? process.env.ALERT_WEBHOOK_URL ?? '').trim();
    if (webhookUrl) {
      await dispatchWebhookAlert(webhookUrl, payload, options.webhookTimeoutMs ?? 5_000);
    }

    throw new SmokeRuleViolationError(payload, err);
  }
}

/** Creates a page- and testInfo-bound `smokeAlert` helper for Playwright fixtures. */
export function createSmokeAlertHelper(
  page: Page,
  testInfo: TestInfo,
  resolvedEnv: ResolvedEnv,
  defaultOptions: Omit<AssertSmokeRuleOptions, 'resolvedEnv'> = {}
): SmokeRuleAssertFn {
  return <T>(
    ruleId: SmokeRuleId,
    checkFn: () => Promise<T> | T,
    options: Omit<AssertSmokeRuleOptions, 'resolvedEnv'> = {}
  ) =>
    assertSmokeRule(page, testInfo, ruleId, checkFn, {
      ...defaultOptions,
      ...options,
      resolvedEnv,
    });
}
