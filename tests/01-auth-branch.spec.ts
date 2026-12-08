import { test, expect } from '../fixtures/testFixtures';
import { ensureAuthenticatedSession, saveAuthState } from '../utils/authSession';

test.use({ trace: 'on-first-retry' });

test.describe('TS_01 & TS_02: Authentication & Branch Selection', () => {
  test(
    '[TS_01][TC_01] @smoke Verify MioSalon Login page loads with email, password, Sign In, and Forgot Password controls',
    async ({ page, loginPage }, testInfo) => {
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await loginPage.goto();
      await loginPage.verifyControlsVisible();

      if (pageErrors.length > 0) {
        await testInfo.attach('login-page-errors.txt', {
          body: Buffer.from(pageErrors.join('\n'), 'utf-8'),
          contentType: 'text/plain',
        });
      }
    }
  );

  test(
    '[TS_01][TC_02] @smoke Verify logging in with registered email and valid password redirects to Choose a branch',
    async ({ page, resolvedEnv, loginPage, branchModal }) => {
      await loginPage.goto();
      await loginPage.login({
        username: resolvedEnv.username,
        password: resolvedEnv.password,
      });

      await expect(page).toHaveURL(new RegExp(resolvedEnv.appointmentPath, 'i'));
      await saveAuthState(page.context(), resolvedEnv.key);

      const landing = await branchModal.waitForPostLoginLanding();
      if (!landing.autoOpened) {
        expect(landing.activeOutletId).toBe(resolvedEnv.outletId);
        await branchModal.openViaUserMenu();
      }

      await expect(branchModal.heading).toBeVisible();
      await expect(branchModal.getCardByOutletId(resolvedEnv.outletId)).toBeVisible();
    }
  );

  test(
    '[TS_02][TC_03] @smoke Verify Choose a branch modal loads available outlets and navigates to Appointment Calendar on selection',
    async ({ page, resolvedEnv, branchModal }) => {
      await ensureAuthenticatedSession(page, resolvedEnv, { selectBranch: false });
      await branchModal.ensureOpen();

      const cards = await branchModal.getVisibleCards();
      expect(cards.length).toBeGreaterThan(0);

      const targetCard = cards.find((c) => c.outletId === resolvedEnv.outletId);
      expect(targetCard, `Expected outlet card for Outlet ID ${resolvedEnv.outletId}`).toBeDefined();
      expect(targetCard?.name.length).toBeGreaterThan(0);

      const staffColumns = await branchModal.selectBranchByOutletId(resolvedEnv.outletId);

      await expect(branchModal.modal).toBeHidden();
      await expect(page).toHaveURL(new RegExp(resolvedEnv.appointmentPath, 'i'));
      expect(staffColumns.length).toBeGreaterThan(0);

      const primaryStaff = resolvedEnv.sharedTestData.services.primary.staff;
      expect(
        staffColumns.some((col) => col.toLowerCase().includes(primaryStaff.toLowerCase())),
        `Expected Calendar staff columns [${staffColumns.join(', ')}] to include "${primaryStaff}"`
      ).toBe(true);

      await saveAuthState(page.context(), resolvedEnv.key);
    }
  );
});
