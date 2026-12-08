import fs from 'fs';
import http from 'http';
import path from 'path';
import { AddressInfo } from 'net';
import playwrightConfig from '../../playwright.config';
import { getCurrentDateTimeLabels, normalizeEnvKey, resolveEnv } from '../../config/env';
import { test, expect } from '../../fixtures/testFixtures';
import { CaptchaBlockedError, detectCaptcha, handleCaptchaIfPresent } from '../../utils/cookieSetup';
import { clearRunState, loadRunState, saveRunState, updateRunState } from '../../utils/runState';
import {
  getDefaultAlertsDir,
  getSmokeRuleDefinition,
  SmokeRuleViolationError,
  type SmokeAlertPayload,
  type SmokeRuleId,
} from '../../utils/smokeAlert';

async function withLocalServer(
  handler: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test.describe('@stage1 Stage 1: Foundation, Config Integration & Alert Engine', () => {
  test.describe('1.1 Config Integration & Runner Wiring', () => {
    test('[Stage1][Config] resolves QA, Dev, and Prod profiles with accurate URLs, outlets, and cookies', () => {
      const qa = resolveEnv('qa');
      expect(qa.key).toBe('qa');
      expect(qa.baseUrl).toBe('https://qa.miostack.com');
      expect(qa.loginUrl).toBe('https://qa.miostack.com/login');
      expect(qa.outletId).toBe('780655');
      expect(qa.cookies[0]).toMatchObject({
        name: 'scp',
        value: '1',
        domain: 'qa.miostack.com',
        path: '/',
        secure: true,
      });

      const dev = resolveEnv('dev');
      expect(dev.key).toBe('dev');
      expect(dev.baseUrl).toBe('https://dev.miostack.com');
      expect(dev.outletId).toBe('780655');
      expect(dev.cookies[0]).toMatchObject({
        name: 'scp',
        value: '1',
        domain: 'dev.miostack.com',
      });

      const prod = resolveEnv('prod');
      const liveAlias = resolveEnv('live');
      expect(prod.key).toBe('prod');
      expect(liveAlias.key).toBe('prod');
      expect(prod.baseUrl).toBe('https://www.miosalon.com');
      expect(prod.outletId).toBe('774739');
      expect(prod.cookies[0]).toMatchObject({
        name: 'scp',
        value: '1',
        domain: 'www.miosalon.com',
      });

      expect(qa.sharedTestData.client.name).toBe('Vinoth S');
      expect(qa.sharedTestData.client.mobile).toBe('9940810382');
      expect(qa.sharedTestData.services.primary).toMatchObject({
        name: 'Hair Cut',
        staff: 'Rita',
        resource: 'Room 1',
      });
      expect(qa.sharedTestData.services.secondary).toMatchObject({
        name: 'Hair Colouring',
        staff: 'John',
        resource: 'Room 2',
      });

      const ruleIds = qa.validationRules.map((r) => r.id);
      expect(ruleIds).toEqual(['1.A.1', '1.A.2', '1.B.1', '2.A.1', '2.B.1', '2.C.1']);
    });

    test('[Stage1][Config] applies process.env overrides and rejects invalid environment keys', () => {
      const prevEnv = {
        BASE_URL: process.env.BASE_URL,
        OUTLET_ID: process.env.OUTLET_ID,
        COOKIE_NAME: process.env.COOKIE_NAME,
        COOKIE_VALUE: process.env.COOKIE_VALUE,
        MANUAL_CAPTCHA_PAUSE: process.env.MANUAL_CAPTCHA_PAUSE,
      };

      try {
        process.env.BASE_URL = 'https://custom-qa.miostack.com/';
        process.env.OUTLET_ID = '999001';
        process.env.COOKIE_NAME = 'CUSTOM_SCP';
        process.env.COOKIE_VALUE = 'enabled';
        process.env.MANUAL_CAPTCHA_PAUSE = 'true';

        const overridden = resolveEnv('qa');
        expect(overridden.baseUrl).toBe('https://custom-qa.miostack.com');
        expect(overridden.loginUrl).toBe('https://custom-qa.miostack.com/login');
        expect(overridden.outletId).toBe('999001');
        expect(overridden.sharedTestData.branch.outletId).toBe('999001');
        expect(overridden.manualCaptchaPause).toBe(true);
        expect(overridden.cookies[0]).toMatchObject({
          name: 'CUSTOM_SCP',
          value: 'enabled',
          domain: 'custom-qa.miostack.com',
        });

        expect(normalizeEnvKey('DEVELOPMENT')).toBe('dev');
        expect(() => normalizeEnvKey('staging')).toThrow(/Unsupported environment/i);
      } finally {
        for (const [key, value] of Object.entries(prevEnv)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = value;
          }
        }
      }
    });

    test('[Stage1][Config] formats dynamic current date and 12-hour time slot labels', () => {
      const afternoon = getCurrentDateTimeLabels(new Date(2026, 11, 4, 14, 5));
      expect(afternoon).toEqual({
        currentDate: '04 Dec, 2026',
        currentTime: '2:05 PM',
      });

      const midnight = getCurrentDateTimeLabels(new Date(2026, 0, 9, 0, 9));
      expect(midnight).toEqual({
        currentDate: '09 Jan, 2026',
        currentTime: '12:09 AM',
      });

      const live = getCurrentDateTimeLabels();
      expect(live.currentDate).toMatch(/^\d{2} [A-Z][a-z]{2}, \d{4}$/);
      expect(live.currentTime).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/);
    });

    test('[Stage1][Runner] Playwright config wires baseURL, single worker, and failure capture', ({
      resolvedEnv,
    }) => {
      expect(playwrightConfig.workers).toBe(1);
      expect(playwrightConfig.fullyParallel).toBe(false);
      expect(playwrightConfig.use?.baseURL).toBe(resolvedEnv.baseUrl);
      expect(playwrightConfig.use?.screenshot).toBe('only-on-failure');
      expect(playwrightConfig.use?.video).toBe('retain-on-failure');
      expect(playwrightConfig.use?.trace).toBe('retain-on-failure');
      expect(playwrightConfig.metadata).toMatchObject({
        env: resolvedEnv.key,
        baseUrl: resolvedEnv.baseUrl,
        outletId: resolvedEnv.outletId,
      });
    });
  });

  test.describe('1.2 Cookie Pre-Setup & CAPTCHA Gate Guard', () => {
    test('[Stage1][Cookie] fixture automatically pre-sets environment cookie on browser context', async ({
      context,
      resolvedEnv,
    }) => {
      const storedCookies = await context.cookies(resolvedEnv.baseUrl);
      const expectedCookie = resolvedEnv.cookies[0];

      const matched = storedCookies.find((c) => c.name === expectedCookie.name);
      expect(matched).toBeDefined();
      expect(matched?.value).toBe(expectedCookie.value);
      expect(matched?.domain).toBe(expectedCookie.domain);
      expect(matched?.path).toBe('/');
      expect(matched?.secure).toBe(true);
    });

    test('[Stage1][Cookie] delivers pre-set cookie header on initial HTTP request', async ({
      page,
      resolvedEnv,
      applyEnvCookiesToContext,
    }) => {
      let receivedCookieHeader = '';

      await withLocalServer(
        (req, res) => {
          receivedCookieHeader = req.headers.cookie ?? '';
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end('<html><body><h1>Login Ready</h1></body></html>');
        },
        async (baseUrl) => {
          await applyEnvCookiesToContext({
            overrideDomain: '127.0.0.1',
            overrideSecure: false,
          });
          await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
          await expect(page.locator('h1')).toHaveText('Login Ready');

          const expected = resolvedEnv.cookies[0];
          expect(receivedCookieHeader).toContain(`${expected.name}=${expected.value}`);
        }
      );
    });

    test('[Stage1][Captcha] passes clean login DOM and stops cleanly with CaptchaBlockedError when CAPTCHA renders', async ({
      page,
      resolvedEnv,
      guardCaptcha,
    }) => {
      await page.setContent(`
        <main>
          <h2>Login to your account</h2>
          <input type="email" placeholder="Enter Email address" />
          <input type="password" placeholder="Enter Password" />
          <button type="submit">Login</button>
        </main>
      `);

      const cleanCheck = await detectCaptcha(page, 200);
      expect(cleanCheck.detected).toBe(false);
      await expect(guardCaptcha({ timeoutMs: 200 })).resolves.toBeUndefined();

      await page.setContent(`
        <main>
          <h2>Login to your account</h2>
          <iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor"></iframe>
          <p>Invalid Captcha</p>
          <button type="submit">Login</button>
        </main>
      `);

      const blockedCheck = await detectCaptcha(page, 500);
      expect(blockedCheck.detected).toBe(true);

      await expect(guardCaptcha({ timeoutMs: 500 })).rejects.toBeInstanceOf(CaptchaBlockedError);

      let pauseHookCalled = false;
      const pauseEnv = { ...resolvedEnv, manualCaptchaPause: true };
      await handleCaptchaIfPresent(page, pauseEnv, {
        timeoutMs: 500,
        onPause: async () => {
          pauseHookCalled = true;
          await page.setContent('<main><h2>Authenticated</h2></main>');
        },
      });
      expect(pauseHookCalled).toBe(true);
    });
  });

  test.describe('1.3 Dynamic RunState Lifecycle', () => {
    test('[Stage1][RunState] initializes dynamic date/time and persists updated runtime fields', async ({
      resolvedEnv,
      runState,
    }, testInfo) => {
      expect(runState.envKey).toBe(resolvedEnv.key);
      expect(runState.outletId).toBe(resolvedEnv.outletId);
      expect(runState.appointment.dateLabel).toMatch(/^\d{2} [A-Z][a-z]{2}, \d{4}$/);
      expect(runState.appointment.clientName).toBe('Vinoth S');
      expect(runState.appointment.services[0].name).toBe('Hair Cut');
      expect(runState.invoice.isEdited).toBe(false);

      updateRunState(runState, {
        appointment: { appointmentId: 'APT-1001', timeSlot: '3:30 PM' },
        billing: { grandTotal: 385, cashPaid: 385, payableAmount: 0 },
        invoice: { invoiceNo: 'INV/26-27/999', invoiceUrl: '/product/feature/invoice/abc/pl' },
      });

      const statePath = testInfo.outputPath(`run-state-${resolvedEnv.key}.json`);
      saveRunState(runState, statePath);

      const loaded = loadRunState(resolvedEnv.key, statePath);
      expect(loaded).not.toBeNull();
      expect(loaded?.appointment.appointmentId).toBe('APT-1001');
      expect(loaded?.billing.payableAmount).toBe(0);
      expect(loaded?.invoice.invoiceNo).toBe('INV/26-27/999');

      clearRunState(resolvedEnv.key, statePath);
      expect(loadRunState(resolvedEnv.key, statePath)).toBeNull();
    });
  });

  test.describe('1.4 Smoke Alert Engine (Rules 1.A.1 - 2.C.1)', () => {
    test('[Stage1][Alert] passes all 6 mandatory smoke rules cleanly without writing alert artifacts', async ({
      page,
      smokeAlert,
    }, testInfo) => {
      const alertsDir = testInfo.outputPath('alerts-pass');

      await page.setContent(`
        <section data-testid="appointment-popup">
          <h3>Appointment Summary</h3>
          <span class="status">Confirmed</span>
          <button>Edit</button>
          <button>Raise Sale</button>
        </section>
      `);

      await smokeAlert(
        '1.A.1',
        async () => {
          await expect(page.locator('[data-testid="appointment-popup"]')).not.toContainText(
            /Processing/i
          );
        },
        { alertsDir }
      );

      await smokeAlert(
        '1.A.2',
        async () => {
          await expect(page.getByRole('button', { name: 'Edit' })).toBeVisible();
          await expect(page.getByRole('button', { name: 'Raise Sale' })).toBeVisible();
        },
        { alertsDir }
      );

      await page.setContent(`
        <table>
          <tbody>
            <tr><td>Vinoth S</td><td>Hair Cut</td><td>Unpaid</td></tr>
          </tbody>
        </table>
      `);
      await smokeAlert(
        '1.B.1',
        async () => {
          const row = page.locator('tbody tr').filter({ hasText: 'Vinoth S' });
          await expect(row).toContainText('Unpaid');
          await expect(row).not.toContainText('Unprocessing');
        },
        { alertsDir }
      );

      await page.setContent(`
        <section data-testid="quick-sale">
          <div>Customer: Vinoth S</div>
          <div>Service: Hair Cut</div>
          <div>Staff: Rita</div>
          <div>Price: 100</div>
        </section>
      `);
      await smokeAlert(
        '2.A.1',
        async () => {
          const panel = page.locator('[data-testid="quick-sale"]');
          await expect(panel).toContainText('Vinoth S');
          await expect(panel).toContainText('Hair Cut');
          await expect(panel).toContainText('Rita');
          await expect(panel).toContainText('100');
        },
        { alertsDir }
      );

      await page.setContent(`
        <section data-testid="invoice-view">
          <div>Vinoth S</div>
          <div>+91 9940810382</div>
          <div>Hair Cut</div>
        </section>
      `);
      await smokeAlert(
        '2.B.1',
        async () => {
          const invoice = page.locator('[data-testid="invoice-view"]');
          await expect(invoice).toContainText('Vinoth S');
          await expect(invoice).toContainText('9940810382');
          await expect(invoice).toContainText('Hair Cut');
        },
        { alertsDir }
      );

      await page.setContent(`
        <table data-testid="sales-list">
          <tbody>
            <tr><td>INV/26-27/101</td><td><button>Edit</button></td></tr>
          </tbody>
        </table>
      `);
      await smokeAlert(
        '2.C.1',
        async () => {
          const row = page.locator('[data-testid="sales-list"] tbody tr').first();
          await expect(row).toContainText('Edit');
          await expect(row).not.toContainText('Unprocessing');
        },
        { alertsDir }
      );

      expect(fs.existsSync(alertsDir)).toBe(false);
    });

    test('[Stage1][Alert] captures screenshot, HTML attachments, JSON log & webhook payload when rule fails', async ({
      page,
      resolvedEnv,
      smokeAlert,
    }, testInfo) => {
      const alertsDir = testInfo.outputPath('alerts-fail');
      expect(getDefaultAlertsDir(resolvedEnv.key)).toBe(
        path.resolve(process.cwd(), 'alerts', resolvedEnv.key)
      );

      const receivedWebhooks: Array<Record<string, unknown>> = [];
      const hookPayloads: SmokeAlertPayload[] = [];

      await withLocalServer(
        (req, res) => {
          let raw = '';
          req.on('data', (chunk) => {
            raw += chunk;
          });
          req.on('end', () => {
            receivedWebhooks.push(JSON.parse(raw) as Record<string, unknown>);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          });
        },
        async (webhookUrl) => {
          await page.setContent(`
            <section data-testid="appointment-popup" style="padding: 24px; border: 2px solid #d97706;">
              <h3>Appointment Summary</h3>
              <span class="badge" style="color: red; font-weight: bold;">Processing</span>
            </section>
          `);

          let caughtError: unknown;
          try {
            await smokeAlert(
              '1.A.1',
              async () => {
                await expect(
                  page.locator('[data-testid="appointment-popup"]').getByText('Processing')
                ).toHaveCount(0, { timeout: 200 });
              },
              {
                alertsDir,
                webhookUrl,
                onAlert: (payload) => {
                  hookPayloads.push(payload);
                },
              }
            );
          } catch (err) {
            caughtError = err;
          }

          expect(caughtError).toBeInstanceOf(SmokeRuleViolationError);
          const violation = caughtError as SmokeRuleViolationError;
          expect(violation.payload.ruleId).toBe('1.A.1');
          expect(violation.payload.env).toBe(resolvedEnv.key);
          expect(violation.payload.screen).toBe(getSmokeRuleDefinition(resolvedEnv, '1.A.1').screen);

          expect(fs.existsSync(violation.payload.screenshotPath)).toBe(true);
          expect(fs.statSync(violation.payload.screenshotPath).size).toBeGreaterThan(1_000);
          expect(fs.existsSync(violation.payload.latestScreenshotPath)).toBe(true);
          expect(path.basename(violation.payload.latestScreenshotPath)).toBe('1.A.1.png');
          expect(fs.existsSync(violation.payload.alertFilePath)).toBe(true);

          const savedJson = JSON.parse(
            fs.readFileSync(violation.payload.alertFilePath, 'utf-8')
          ) as SmokeAlertPayload;
          expect(savedJson.ruleId).toBe('1.A.1');
          expect(savedJson.errorMessage.length).toBeGreaterThan(0);

          expect(hookPayloads).toHaveLength(1);
          expect(hookPayloads[0].ruleId).toBe('1.A.1');

          expect(receivedWebhooks).toHaveLength(1);
          expect(receivedWebhooks[0].ruleId).toBe('1.A.1');
          expect(String(receivedWebhooks[0].text)).toContain('Rule 1.A.1 failed');

          const attachmentNames = testInfo.attachments.map((a) => a.name);
          expect(attachmentNames).toContain('smoke-alert-1.A.1.png');
          expect(attachmentNames).toContain('smoke-alert-1.A.1.json');
        }
      );

      const unprocessingScenarios: Array<{ ruleId: SmokeRuleId; html: string }> = [
        {
          ruleId: '1.B.1',
          html: '<table><tr><td>Vinoth S</td><td>Unprocessing</td></tr></table>',
        },
        {
          ruleId: '2.C.1',
          html: '<table><tr><td>INV/26-27/101</td><td>Unprocessing</td></tr></table>',
        },
      ];

      for (const scenario of unprocessingScenarios) {
        await page.setContent(scenario.html);
        await expect(
          smokeAlert(
            scenario.ruleId,
            async () => {
              await expect(page.locator('table')).not.toContainText('Unprocessing', {
                timeout: 200,
              });
            },
            { alertsDir }
          )
        ).rejects.toBeInstanceOf(SmokeRuleViolationError);

        expect(fs.existsSync(path.join(alertsDir, `${scenario.ruleId}.png`))).toBe(true);
      }
    });

    test('[Stage1][Alert] preserves rule failure and local screenshot even if webhook delivery fails', async ({
      page,
      smokeAlert,
    }, testInfo) => {
      const alertsDir = testInfo.outputPath('alerts-webhook-down');

      await withLocalServer(
        (_req, res) => {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('Webhook Down');
        },
        async (webhookUrl) => {
          await page.setContent('<div id="billing">Customer missing</div>');

          let caught: unknown;
          try {
            await smokeAlert(
              '2.A.1',
              async () => {
                await expect(page.locator('#billing')).toContainText('Hair Cut', { timeout: 200 });
              },
              { alertsDir, webhookUrl }
            );
          } catch (err) {
            caught = err;
          }

          expect(caught).toBeInstanceOf(SmokeRuleViolationError);
          const violation = caught as SmokeRuleViolationError;
          expect(fs.existsSync(violation.payload.screenshotPath)).toBe(true);
          expect(fs.existsSync(violation.payload.alertFilePath)).toBe(true);
        }
      );
    });
  });
});
