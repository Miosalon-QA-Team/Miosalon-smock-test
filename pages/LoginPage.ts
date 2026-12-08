import { expect, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import { applyEnvCookies, handleCaptchaIfPresent } from '../utils/cookieSetup';

export interface LoginGotoOptions {
  /** Navigate to `baseUrl/` first and click the top-right header Login button (defaults to `true` unless `url` or `LOGIN_DIRECT=true` is set). */
  viaHomeHeader?: boolean;
  /** Override target login URL (useful for local contract tests). */
  url?: string;
  /** Maximum milliseconds to wait for CAPTCHA check on load (default: 1000). */
  captchaTimeoutMs?: number;
}

export interface LoginOptions {
  username?: string;
  password?: string;
  viaHomeHeader?: boolean;
  expectedUrlPattern?: RegExp;
  captchaTimeoutMs?: number;
}

/**
 * Page Object Model for MioSalon Login (`TS_01`: `TC_01`–`TC_02`).
 * Pre-sets environment cookies, opens the login page via the home header (`headerLogin` / fallback)
 * or direct `loginUrl`, verifies controls, and guards against CAPTCHA gates.
 */
export class LoginPage {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;

  readonly headerLogin: Locator;
  readonly generalLoginFallback: Locator;
  readonly emailInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;
  readonly submitButtonFallback: Locator;
  readonly forgotPasswordLink: Locator;
  readonly forgotPasswordPrompt: Locator;
  readonly captchaErrorBanner: Locator;
  readonly visibleErrorMessages: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.headerLogin = page
      .locator('header, nav, [class*="header" i], [class*="nav" i], [class*="top" i]')
      .locator('a, button')
      .filter({ hasText: /log\s*in|sign\s*in/i })
      .locator('visible=true');

    this.generalLoginFallback = page
      .locator('a, button')
      .filter({ hasText: /log\s*in|sign\s*in/i })
      .locator('visible=true');

    this.emailInput = page
      .locator(
        'input#username, ' +
          'input[type="email"], ' +
          'input[name="email"], ' +
          'input[name="username"], ' +
          'input[placeholder*="email" i], ' +
          'input[placeholder*="username" i]'
      )
      .locator('visible=true')
      .first();

    this.passwordInput = page
      .locator('input#password, input[type="password"]')
      .locator('visible=true')
      .first();

    this.submitButton = page
      .locator(
        'button#login, ' +
          'button[type="submit"]:below(input[type="password"]), ' +
          'input[type="submit"]:below(input[type="password"]), ' +
          'button:has-text("Login"):below(input[type="password"]), ' +
          'button:has-text("Log in"):below(input[type="password"]), ' +
          'button:has-text("Sign in"):below(input[type="password"])'
      )
      .locator('visible=true')
      .first();

    this.submitButtonFallback = page
      .locator('form button[type="submit"], form input[type="submit"], form button')
      .filter({ hasText: /log\s*in|sign\s*in/i })
      .locator('visible=true')
      .first();

    this.forgotPasswordLink = page
      .locator(
        'a[href*="reset" i], ' +
          'a[href*="forgot" i], ' +
          'a:has-text("Forgot Password"), ' +
          'a:has-text("Forget Password"), ' +
          'a:has-text("Reset")'
      )
      .locator('visible=true')
      .first();

    this.forgotPasswordPrompt = page
      .locator('label, p, span, div, a')
      .filter({ hasText: /forg[eo]t\s*password/i })
      .locator('visible=true')
      .first();

    this.captchaErrorBanner = page.locator('#captchaErrormsg');
    this.visibleErrorMessages = page
      .locator('#captchaErrormsg, .alert-danger, .toast-error, [class*="error" i]')
      .locator('visible=true');
  }

  /** Resolves the primary submit control, falling back to a form-scoped Login/Sign In button. */
  async getSubmitControl(): Promise<Locator> {
    if ((await this.submitButton.count()) > 0) {
      return this.submitButton;
    }
    return this.submitButtonFallback;
  }

  /**
   * Navigates to the MioSalon Login screen (directly via `loginUrl` or via `baseUrl/` header Login)
   * and immediately guards against any visible CAPTCHA challenge.
   */
  async goto(options: LoginGotoOptions = {}): Promise<void> {
    await applyEnvCookies(this.page.context(), this.resolvedEnv);

    const useHomeHeader =
      options.viaHomeHeader ?? (!options.url && process.env.LOGIN_DIRECT !== 'true');

    if (useHomeHeader) {
      await this.page.goto(`${this.resolvedEnv.baseUrl}/`, { waitUntil: 'domcontentloaded' });
      const alreadyOnLogin = this.page
        .url()
        .toLowerCase()
        .includes(this.resolvedEnv.loginPath.toLowerCase());

      if (!alreadyOnLogin) {
        const headerVisible = await this.headerLogin
          .first()
          .waitFor({ state: 'visible', timeout: 5_000 })
          .then(() => true)
          .catch(() => false);

        if (headerVisible) {
          await this.headerLogin.first().click();
        } else {
          const generalVisible = await this.generalLoginFallback
            .first()
            .waitFor({ state: 'visible', timeout: 5_000 })
            .then(() => true)
            .catch(() => false);

          if (generalVisible) {
            await this.generalLoginFallback.first().click();
          } else {
            await this.page.goto(this.resolvedEnv.loginUrl, { waitUntil: 'load' });
          }
        }
      }

      await this.emailInput.waitFor({ state: 'visible', timeout: 15_000 });
      await this.page.waitForLoadState('load').catch(() => {});
    } else {
      const targetUrl = options.url ?? this.resolvedEnv.loginUrl;
      await this.page.goto(targetUrl, { waitUntil: 'load' });
      await this.emailInput.waitFor({ state: 'visible', timeout: 15_000 });
    }

    await handleCaptchaIfPresent(this.page, this.resolvedEnv, {
      timeoutMs: options.captchaTimeoutMs ?? 1_000,
    });
  }

  /** Asserts Login form controls (`Email`, masked `Password`, `Login/Sign In`, `Forgot Password/Reset`) are visible & enabled. */
  async verifyControlsVisible(captchaTimeoutMs = 1_000): Promise<void> {
    await handleCaptchaIfPresent(this.page, this.resolvedEnv, { timeoutMs: captchaTimeoutMs });

    await expect(this.emailInput).toBeVisible();
    await expect(this.emailInput).toBeEnabled();

    await expect(this.passwordInput).toBeVisible();
    await expect(this.passwordInput).toBeEnabled();
    await expect(this.passwordInput).toHaveAttribute('type', 'password');

    const submitControl = await this.getSubmitControl();
    await expect(submitControl).toBeVisible();
    await expect(submitControl).toBeEnabled();

    const hasForgotLink = (await this.forgotPasswordLink.count()) > 0;
    if (hasForgotLink) {
      await expect(this.forgotPasswordLink).toBeVisible();
      await expect(this.forgotPasswordLink).toBeEnabled();
    } else {
      await expect(this.forgotPasswordPrompt).toBeVisible();
    }
  }

  /** Fills email and password while verifying password characters remain masked (`type="password"`). */
  async fillCredentials(
    username = this.resolvedEnv.username,
    password = this.resolvedEnv.password
  ): Promise<void> {
    await this.emailInput.waitFor({ state: 'visible', timeout: 15_000 });
    await this.emailInput.fill(username);

    await this.passwordInput.waitFor({ state: 'visible', timeout: 5_000 });
    await expect(this.passwordInput).toHaveAttribute('type', 'password');
    await this.passwordInput.fill(password);
    await expect(this.passwordInput).toHaveAttribute('type', 'password');
  }

  /** Clicks the login submit button below the password textbox. */
  async submit(): Promise<void> {
    const submitControl = await this.getSubmitControl();
    await submitControl.waitFor({ state: 'visible', timeout: 5_000 });
    await submitControl.click();
  }

  /**
   * Signs into MioSalon with configured or provided credentials and confirms post-login redirect.
   * Stops immediately with `CaptchaBlockedError` if a CAPTCHA challenge or `Invalid Captcha` banner appears.
   */
  async login(options: LoginOptions = {}): Promise<void> {
    const currentUrl = this.page.url();
    const isOnLogin = currentUrl.toLowerCase().includes(this.resolvedEnv.loginPath.toLowerCase());
    if (options.viaHomeHeader || !isOnLogin) {
      await this.goto({
        viaHomeHeader: options.viaHomeHeader,
        captchaTimeoutMs: options.captchaTimeoutMs,
      });
    } else {
      await handleCaptchaIfPresent(this.page, this.resolvedEnv, {
        timeoutMs: options.captchaTimeoutMs ?? 1_000,
      });
    }

    await this.fillCredentials(options.username, options.password);
    await this.submit();

    const expectedPattern = options.expectedUrlPattern ?? /\/product\/feature\/appointment/i;
    let settled = false;

    const redirectPromise = (async () => {
      await this.page.waitForURL((url) => expectedPattern.test(url.toString()), {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      settled = true;
      return 'redirected' as const;
    })();

    const captchaOrErrorPromise = (async () => {
      const deadline = Date.now() + 28_000;
      while (!settled && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (settled) {
          return 'redirected' as const;
        }
        const captchaVis = await this.captchaErrorBanner.isVisible().catch(() => false);
        if (captchaVis) {
          await handleCaptchaIfPresent(this.page, this.resolvedEnv, { timeoutMs: 300 });
        }
        if (this.page.url().toLowerCase().includes(this.resolvedEnv.loginPath.toLowerCase())) {
          const visibleErrs = await this.visibleErrorMessages.allInnerTexts().catch(() => []);
          const meaningfulErr = visibleErrs.map((t) => t.trim()).find((t) => t.length > 0);
          if (meaningfulErr) {
            if (/captcha/i.test(meaningfulErr)) {
              await handleCaptchaIfPresent(this.page, this.resolvedEnv, { timeoutMs: 300 });
            }
            return `error:${meaningfulErr}` as const;
          }
        }
      }
      return 'timeout' as const;
    })();

    const outcome = await Promise.race([redirectPromise, captchaOrErrorPromise]);
    settled = true;

    if (outcome.startsWith('error:')) {
      throw new Error(
        `[LoginPage][${this.resolvedEnv.key}] Login failed on "${this.page.url()}": ${outcome.slice(6)}`
      );
    }

    if (outcome !== 'redirected') {
      await handleCaptchaIfPresent(this.page, this.resolvedEnv, { timeoutMs: 300 });
      await this.page.waitForURL((url) => expectedPattern.test(url.toString()), {
        waitUntil: 'domcontentloaded',
        timeout: 5_000,
      });
    }

    await expect(this.page).not.toHaveURL(/\/login/i);
  }
}
