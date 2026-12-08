import type { BrowserContext, Page } from '@playwright/test';
import { getCurrentDateTimeLabels } from '../config/env';
import { test, expect } from '../fixtures/testFixtures';
import { AppointmentPage } from '../pages/AppointmentPage';
import { BranchModal } from '../pages/BranchModal';
import { InvoicePage } from '../pages/InvoicePage';
import { LoginPage } from '../pages/LoginPage';
import { QuickSalePage } from '../pages/QuickSalePage';
import { ReportsPage } from '../pages/ReportsPage';
import { saveAuthState } from '../utils/authSession';
import { applyEnvCookies } from '../utils/cookieSetup';
import { createRunState, saveRunState, updateRunState, type RunState } from '../utils/runState';
import { createSmokeAlertHelper } from '../utils/smokeAlert';

test.use({ trace: 'on-first-retry' });

/**
 * End-to-End Critical Path Release Gate (`TS_01` -> `TS_08`, tagged `@e2e`):
 * Single continuous browser journey validating login, branch selection, two-service appointment lifecycle,
 * Service List verification, Raise Sale billing, Cash Checkout, Invoice rendering, and Sales List Action.
 * Enforces all 6 mandatory smoke rules (`1.A.1`, `1.A.2`, `1.B.1`, `2.A.1`, `2.B.1`, `2.C.1`).
 */
test.describe.serial('E2E Smoke Release Gate (TS_01 -> TS_08 | All 6 Rules)', () => {
  let context: BrowserContext;
  let page: Page;
  let loginPage: LoginPage;
  let branchModal: BranchModal;
  let appt: AppointmentPage;
  let reports: ReportsPage;
  let quickSale: QuickSalePage;
  let invoice: InvoicePage;
  let e2eState: RunState;

  let primarySlot = '';
  let secondarySlot = '';
  let invoiceNo = '';

  test.beforeAll(async ({ browser, resolvedEnv }) => {
    context = await browser.newContext();
    await applyEnvCookies(context, resolvedEnv);
    page = await context.newPage();

    loginPage = new LoginPage(page, resolvedEnv);
    branchModal = new BranchModal(page, resolvedEnv);
    appt = new AppointmentPage(page, resolvedEnv);
    reports = new ReportsPage(page, resolvedEnv);
    quickSale = new QuickSalePage(page, resolvedEnv);
    invoice = new InvoicePage(page, resolvedEnv);

    e2eState = createRunState(resolvedEnv);
  });

  test.afterAll(async () => {
    await context?.close().catch(() => {});
  });

  test('[E2E][TS_01-TS_02] Sign in and land on active branch Appointment Calendar', async ({ resolvedEnv }) => {
    await test.step('[TC_01] Verify MioSalon Login page loads with email and password controls', async () => {
      await loginPage.goto();
      await expect(loginPage.emailInput).toBeVisible();
      await expect(loginPage.passwordInput).toBeVisible();
    });

    await test.step('[TC_02] Sign in with registered email and valid password', async () => {
      await loginPage.login();
    });

    await test.step('[TC_03] Select branch by Outlet ID and load Appointment Calendar', async () => {
      const staffColumns = await branchModal.selectBranchByOutletId(resolvedEnv.outletId);
      expect(staffColumns.length).toBeGreaterThan(0);

      await saveAuthState(context, resolvedEnv.key);
    });
  });

  test('[E2E][TS_03-TS_04] Book Hair Cut, verify Summary Popup (1.A.1, 1.A.2), Edit & add Hair Colouring', async ({
    resolvedEnv,
  }, testInfo) => {
    testInfo.setTimeout(120_000);
    const smokeAlert = createSmokeAlertHelper(page, testInfo, resolvedEnv);
    const { currentDate } = getCurrentDateTimeLabels();
    const { client, services } = resolvedEnv.sharedTestData;

    const startTime = await test.step('[TC_04] Open New Appointment from Calendar quick-add button', async () => {
      await appt.ensureCalendarReady();
      const slot = appt.getCurrentStartTimeSlot();
      await appt.openNewAppointment();
      return slot;
    });

    await test.step('[TC_05] Select registered client profile', async () => {
      await appt.selectRegisteredClient(client.mobile);
    });

    const primaryAdded = await test.step('[TC_06] Set start time and add primary service Hair Cut', async () => {
      await appt.setStartTime(startTime);
      return await appt.addService(services.primary.name);
    });

    await test.step('[TC_07] Assign staff and resource to Hair Cut', async () => {
      await appt.assignServiceStaffAndResource(0, services.primary.staff, services.primary.resource);
      primarySlot = (await appt.getServiceCardTimeSlot(0)) || startTime;
    });

    await test.step('[TC_08] Review Appointment Summary and save appointment', async () => {
      await appt.proceedToAppointmentSummary();
      await appt.saveNewAppointment();
      await page.waitForTimeout(1_500);
    });

    const popup = await test.step('[TC_09] Open Appointment Summary card popup from Calendar', async () => {
      return await appt.openCalendarEventPopup({
        clientName: client.name,
        serviceName: services.primary.name,
        timeSlot: primarySlot,
        appointmentId: appt.lastCreatedAppointmentId,
      });
    });

    await test.step("[TC_10] [Smoke Rule 1.A.1] Verify 'Processing' label is NOT displayed on popup", async () => {
      await smokeAlert('1.A.1', async () => {
        expect(popup.processingVisible).toBe(false);
      });
    });

    await test.step("[TC_11] [Smoke Rule 1.A.2] Verify both 'Edit' and 'Raise Sale' buttons are visible", async () => {
      await smokeAlert('1.A.2', async () => {
        await expect(appt.summaryPopupEditButton).toBeVisible({ timeout: 2_000 });
        await expect(appt.summaryPopupEditButton).toBeInViewport({ timeout: 2_000 });
        await expect(appt.summaryPopupRaiseSaleButton).toBeVisible({ timeout: 2_000 });
        await expect(appt.summaryPopupRaiseSaleButton).toBeInViewport({ timeout: 2_000 });
        if (await appt.summaryPopupCancelButton.isVisible().catch(() => false)) {
          await expect(appt.summaryPopupCancelButton).toBeInViewport({ timeout: 2_000 });
        }
      });
    });

    const secondaryAdded = await test.step('[TC_12] Click Edit and add secondary service Hair Colouring', async () => {
      await appt.clickEditFromPopup();
      return await appt.addService(services.secondary.name);
    });

    await test.step('[TC_13] Assign staff and resource to Hair Colouring', async () => {
      await appt.assignServiceStaffAndResource(1, services.secondary.staff, services.secondary.resource);
      secondarySlot = await appt.getServiceCardTimeSlot(1);
    });

    const totals = await test.step('[TC_14] Review combined Appointment Summary and update appointment', async () => {
      const summaryTotals = await appt.proceedToAppointmentSummary();
      await appt.updateAppointment();
      return summaryTotals;
    });

    updateRunState(e2eState, {
      appointment: {
        appointmentId: appt.lastCreatedAppointmentId,
        dateLabel: currentDate,
        timeSlot: primarySlot,
        services: [
          {
            name: services.primary.name,
            staff: services.primary.staff,
            resource: services.primary.resource,
            timeSlot: primarySlot,
            price: primaryAdded.price,
          },
          {
            name: services.secondary.name,
            staff: services.secondary.staff,
            resource: services.secondary.resource,
            timeSlot: secondarySlot,
            price: secondaryAdded.price,
          },
        ],
      },
      billing: {
        subTotal: totals.itemTotal,
        tax: totals.tax,
        grandTotal: totals.checkoutTotal,
      },
    });
    saveRunState(e2eState);
  });

  test("[E2E][TS_05] Verify Service List shows unpaid appointment (Rule 1.B.1: 'Unpaid', not 'Unprocessing')", async ({
    resolvedEnv,
  }, testInfo) => {
    const smokeAlert = createSmokeAlertHelper(page, testInfo, resolvedEnv);
    const { client } = resolvedEnv.sharedTestData;

    await test.step('[TC_15] Navigate to Reports -> Service List and generate report', async () => {
      await reports.navigateViaSidebar();
      await reports.selectReportType('Service List');
      await reports.clickView();
    });

    await test.step("[TC_16] [Smoke Rule 1.B.1] Verify Paid Status is 'Unpaid' (not 'Unprocessing')", async () => {
      await smokeAlert('1.B.1', async () => {
        for (const svc of e2eState.appointment.services) {
          const startTime = svc.timeSlot?.split('-')[0]?.trim();
          let rows = await reports.findServiceRows({
            customerMobile: client.mobile,
            serviceName: svc.name,
            staffName: svc.staff,
            startTime,
            excludeCancelled: true,
          });
          if (rows.length === 0 && startTime) {
            rows = await reports.findServiceRows({
              customerMobile: client.mobile,
              serviceName: svc.name,
              staffName: svc.staff,
              excludeCancelled: true,
            });
          }
          expect(rows.length).toBeGreaterThan(0);
          expect(rows[0].paidStatus).not.toMatch(/Unprocessing/i);
          expect(rows[0].paidStatus).toBe('Unpaid');
        }
      });
    });
  });

  test('[E2E][TS_06-TS_07] Raise Sale (Rule 2.A.1), Checkout in Cash, and verify Invoice (Rule 2.B.1)', async ({
    resolvedEnv,
  }, testInfo) => {
    const smokeAlert = createSmokeAlertHelper(page, testInfo, resolvedEnv);
    const { client, services } = resolvedEnv.sharedTestData;

    await test.step('[TC_17] Open appointment popup, click Raise Sale, and load Quick Sale', async () => {
      await page.goto(resolvedEnv.appointmentUrl, { waitUntil: 'domcontentloaded' });
      await appt.openCalendarEventPopup({
        clientName: client.name,
        serviceName: services.primary.name,
        timeSlot: primarySlot,
        appointmentId: e2eState.appointment.appointmentId ?? appt.lastCreatedAppointmentId,
      });
      await appt.clickRaiseSaleFromPopup();
      await quickSale.waitForLoaded({ mode: 'ap', expectedMinRows: 2 });
    });

    await test.step('[TC_18] [Smoke Rule 2.A.1] Verify Quick Sale displays Customer, Service, Staff, and Price', async () => {
      await smokeAlert('2.A.1', async () => {
        const qsDetails = await quickSale.getDetails();
        QuickSalePage.assertMatchesAppointment(qsDetails, {
          customerName: client.name,
          customerMobile: client.mobile,
          services: [
            { name: services.primary.name, staff: services.primary.staff },
            { name: services.secondary.name, staff: services.secondary.staff },
          ],
        });
      });
    });

    const qsDetails = await test.step('[TC_19] Verify Quick Sale Billing Summary and full Cash payment', async () => {
      const details = await quickSale.getDetails();
      const payable = await quickSale.getPayableAmount();
      if (payable >= 0.05) {
        await quickSale.setCashAmount(details.grandTotal);
      }
      return details;
    });

    const invoiceUrl = await test.step('[TC_20] Click Checkout with Cash payment and redirect to Invoice', async () => {
      const url = await quickSale.checkout();
      await invoice.waitForLoaded();
      return url;
    });

    const invDetails = await test.step('[TC_22][TC_23] [Smoke Rule 2.B.1] Verify generated Invoice loads with Customer, Mobile, and Service details', async () => {
      await smokeAlert('2.B.1', async () => {
        const details = await invoice.getDetails();
        InvoicePage.assertMatchesBooking(details, {
          customerName: client.name,
          customerMobile: client.mobile,
          services: [
            { name: services.primary.name, staff: services.primary.staff },
            { name: services.secondary.name, staff: services.secondary.staff },
          ],
        });
      });

      return await invoice.getDetails();
    });

    invoiceNo = invDetails.billNumber;

    updateRunState(e2eState, {
      billing: {
        quickSaleUrl: qsDetails.currentUrl,
        subTotal: invDetails.netAmount || qsDetails.subTotal,
        tax: qsDetails.taxAmount,
        grandTotal: invDetails.grandTotal,
        cashPaid: invDetails.amountPaid,
        payableAmount: invDetails.outstanding,
      },
      invoice: {
        invoiceNo,
        invoiceUrl,
        isEdited: false,
      },
    });
    saveRunState(e2eState);
  });

  test("[E2E][TS_08] Verify Sales List lists generated bill with 'Edit' Action (Rule 2.C.1)", async ({
    resolvedEnv,
  }, testInfo) => {
    const smokeAlert = createSmokeAlertHelper(page, testInfo, resolvedEnv);

    await test.step('[TC_24] Navigate to Reports -> Sales List and generate report', async () => {
      await reports.navigateViaSidebar();
      await reports.selectReportType('Sales List');
      await reports.clickView();
    });

    await test.step("[TC_25] [Smoke Rule 2.C.1] Verify Action column displays 'Edit' (not 'Unprocessing')", async () => {
      await smokeAlert('2.C.1', async () => {
        const rows = await reports.findSalesRows({ refNo: invoiceNo });
        expect(rows.length).toBeGreaterThan(0);
        expect(rows[0].actionText).not.toMatch(/Unprocessing/i);
        expect(rows[0].actionText).toMatch(/Edit/i);
        expect(rows[0].hasEditAction).toBe(true);
      });
    });
  });
});
