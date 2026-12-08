import { test as base, expect } from '@playwright/test';
import { env, type ResolvedEnv } from '../config/env';
import { AppointmentPage } from '../pages/AppointmentPage';
import { BranchModal } from '../pages/BranchModal';
import { InvoicePage } from '../pages/InvoicePage';
import { LoginPage } from '../pages/LoginPage';
import { QuickSalePage } from '../pages/QuickSalePage';
import { ReportsPage } from '../pages/ReportsPage';
import { ensureAuthenticatedSession, type EnsureSessionOptions } from '../utils/authSession';
import {
  applyEnvCookies,
  handleCaptchaIfPresent,
  type CaptchaHandleOptions,
  type CookieApplyOptions,
} from '../utils/cookieSetup';
import { createRunState, type RunState } from '../utils/runState';
import { createSmokeAlertHelper, type SmokeRuleAssertFn } from '../utils/smokeAlert';

export interface SmokeTestFixtures {
  resolvedEnv: ResolvedEnv;
  runState: RunState;
  smokeAlert: SmokeRuleAssertFn;
  loginPage: LoginPage;
  branchModal: BranchModal;
  appointmentPage: AppointmentPage;
  reportsPage: ReportsPage;
  quickSalePage: QuickSalePage;
  invoicePage: InvoicePage;
  applyEnvCookiesToContext: (options?: CookieApplyOptions) => Promise<void>;
  guardCaptcha: (options?: CaptchaHandleOptions) => Promise<void>;
  loginAndSelectBranch: (options?: EnsureSessionOptions) => Promise<string[]>;
}

export const test = base.extend<SmokeTestFixtures>({
  resolvedEnv: async ({}, use) => {
    await use(env);
  },

  context: async ({ context, resolvedEnv }, use) => {
    await applyEnvCookies(context, resolvedEnv);
    await use(context);
  },

  applyEnvCookiesToContext: async ({ context, resolvedEnv }, use) => {
    await use(async (options?: CookieApplyOptions) => {
      await applyEnvCookies(context, resolvedEnv, options);
    });
  },

  guardCaptcha: async ({ page, resolvedEnv }, use) => {
    await use(async (options?: CaptchaHandleOptions) => {
      await handleCaptchaIfPresent(page, resolvedEnv, options);
    });
  },

  loginPage: async ({ page, resolvedEnv }, use) => {
    await use(new LoginPage(page, resolvedEnv));
  },

  branchModal: async ({ page, resolvedEnv }, use) => {
    await use(new BranchModal(page, resolvedEnv));
  },

  appointmentPage: async ({ page, resolvedEnv }, use) => {
    await use(new AppointmentPage(page, resolvedEnv));
  },

  reportsPage: async ({ page, resolvedEnv }, use) => {
    await use(new ReportsPage(page, resolvedEnv));
  },

  quickSalePage: async ({ page, resolvedEnv }, use) => {
    await use(new QuickSalePage(page, resolvedEnv));
  },

  invoicePage: async ({ page, resolvedEnv }, use) => {
    await use(new InvoicePage(page, resolvedEnv));
  },

  loginAndSelectBranch: async ({ page, resolvedEnv }, use) => {
    await use(async (options?: EnsureSessionOptions) => {
      const result = await ensureAuthenticatedSession(page, resolvedEnv, options);
      return result.staffColumns;
    });
  },

  runState: async ({ resolvedEnv }, use) => {
    const state = createRunState(resolvedEnv);
    await use(state);
  },

  smokeAlert: async ({ page, resolvedEnv }, use, testInfo) => {
    const helper = createSmokeAlertHelper(page, testInfo, resolvedEnv);
    await use(helper);
  },
});

export { expect };
