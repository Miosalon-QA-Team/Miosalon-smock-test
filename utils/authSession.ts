import fs from 'fs';
import path from 'path';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import type { EnvKey, ResolvedEnv } from '../config/env';
import { BranchModal } from '../pages/BranchModal';
import { LoginPage } from '../pages/LoginPage';
import { applyEnvCookies } from './cookieSetup';

export interface AuthSessionResult {
  reusedSession: boolean;
  staffColumns: string[];
  authStatePath: string;
}

export interface EnsureSessionOptions {
  /** Select the configured `outletId` if not already active on Calendar (default: true). */
  selectBranch?: boolean;
  /** Override Outlet ID (defaults to `resolvedEnv.outletId`). */
  outletId?: string;
  /** Override storageState file path (defaults to `test-results/auth-state-<env>.json`). */
  authStatePath?: string;
  /** Force fresh login even if an existing storageState file is on disk. */
  forceFreshLogin?: boolean;
}

/** Returns the default storageState path under `test-results/` for an environment. */
export function getDefaultAuthStatePath(envKey: EnvKey): string {
  return path.resolve(process.cwd(), 'test-results', `auth-state-${envKey}.json`);
}

/** Saves Playwright `storageState` (cookies + localStorage) to disk for reuse across specs. */
export async function saveAuthState(
  context: BrowserContext,
  envKey: EnvKey,
  filePath: string = getDefaultAuthStatePath(envKey)
): Promise<string> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await context.storageState({ path: filePath });
  return filePath;
}

/** Removes any cached `storageState` file for the given environment. */
export function clearAuthState(
  envKey: EnvKey,
  filePath: string = getDefaultAuthStatePath(envKey)
): void {
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

/** Creates a new `BrowserContext` pre-loaded with `storageState` (if saved) and environment cookies. */
export async function createAuthenticatedContext(
  browser: Browser,
  resolvedEnv: ResolvedEnv,
  authStatePath: string = getDefaultAuthStatePath(resolvedEnv.key)
): Promise<BrowserContext> {
  const hasSavedState = fs.existsSync(authStatePath);
  const context = await browser.newContext(
    hasSavedState ? { storageState: authStatePath } : undefined
  );
  await applyEnvCookies(context, resolvedEnv);
  return context;
}

/**
 * Ensures the given `page` is authenticated and positioned on the Appointment Calendar for `resolvedEnv.outletId`.
 * Reuses cached `storageState` cookies when valid; otherwise logs in via `LoginPage`, saves `storageState`,
 * and selects the configured branch via `BranchModal`.
 */
export async function ensureAuthenticatedSession(
  page: Page,
  resolvedEnv: ResolvedEnv,
  options: EnsureSessionOptions = {}
): Promise<AuthSessionResult> {
  const selectBranch = options.selectBranch ?? true;
  const outletId = options.outletId ?? resolvedEnv.outletId;
  const authStatePath = options.authStatePath ?? getDefaultAuthStatePath(resolvedEnv.key);

  await applyEnvCookies(page.context(), resolvedEnv);

  if (!options.forceFreshLogin && fs.existsSync(authStatePath)) {
    const rawState = JSON.parse(fs.readFileSync(authStatePath, 'utf-8')) as {
      cookies?: Parameters<BrowserContext['addCookies']>[0];
    };
    if (Array.isArray(rawState.cookies) && rawState.cookies.length > 0) {
      await page.context().addCookies(rawState.cookies);
    }

    await page.goto(resolvedEnv.appointmentUrl, { waitUntil: 'domcontentloaded' });
    await Promise.race([
      page.waitForURL((u) => u.toString().toLowerCase().includes(resolvedEnv.loginPath.toLowerCase()), {
        timeout: 4_000,
      }),
      page.locator('#dd-user-menu, #choosebranch').first().waitFor({ state: 'attached', timeout: 4_000 }),
    ]).catch(() => {});

    const landedOnLogin = page.url().toLowerCase().includes(resolvedEnv.loginPath.toLowerCase());
    if (!landedOnLogin) {
      const branchModal = new BranchModal(page, resolvedEnv);
      let staffColumns: string[] = [];
      if (selectBranch) {
        const landing = await branchModal.waitForPostLoginLanding(2_500);
        if (landing.autoOpened || (landing.activeOutletId && landing.activeOutletId !== outletId)) {
          staffColumns = await branchModal.selectBranchByOutletId(outletId);
        } else {
          staffColumns = await branchModal.waitForCalendarLoaded();
        }
      }
      return { reusedSession: true, staffColumns, authStatePath };
    }
  }

  const loginPage = new LoginPage(page, resolvedEnv);
  await loginPage.goto();
  await loginPage.login();

  const branchModal = new BranchModal(page, resolvedEnv);
  let staffColumns: string[] = [];
  if (selectBranch) {
    const landing = await branchModal.waitForPostLoginLanding();
    if (landing.autoOpened || (landing.activeOutletId && landing.activeOutletId !== outletId)) {
      staffColumns = await branchModal.selectBranchByOutletId(outletId);
    } else {
      staffColumns = await branchModal.waitForCalendarLoaded();
    }
  }

  await saveAuthState(page.context(), resolvedEnv.key, authStatePath);
  return { reusedSession: false, staffColumns, authStatePath };
}
