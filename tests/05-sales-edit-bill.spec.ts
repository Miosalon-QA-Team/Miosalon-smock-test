import type { BrowserContext, Page } from '@playwright/test';
import { getCurrentDateTimeLabels } from '../config/env';
import { test, expect } from '../fixtures/testFixtures';
import { AppointmentPage } from '../pages/AppointmentPage';
import { InvoicePage } from '../pages/InvoicePage';
import { QuickSalePage } from '../pages/QuickSalePage';
import { ReportsPage } from '../pages/ReportsPage';
import { createAuthenticatedContext, ensureAuthenticatedSession } from '../utils/authSession';
import { createRunState, loadRunState, saveRunState, updateRunState, type RunState } from '../utils/runState';
import { createSmokeAlertHelper } from '../utils/smokeAlert';

test.use({ trace: 'on-first-retry' });

test.describe('TS_08, TS_09 & TS_10: Sales List, Edit Invoice & Corrected Bill', () => {
  test.describe.serial('Sales List Rule (2.C.1) -> One-Time Edit Invoice -> Corrected Bill -> Lock', () => {
    let context: BrowserContext;
    let mainPage: Page;
    let editTabPage: Page | null = null;
    let reports: ReportsPage;
    let editQuickSale: QuickSalePage;
    let editInvoice: InvoicePage;
    let sharedRunState: RunState;
    let targetInvoiceNo = '';
    let expectedCashAmount = 0;

    test.beforeAll(async ({ browser, resolvedEnv }, testInfo) => {
      testInfo.setTimeout(120_000);
      context = await createAuthenticatedContext(browser, resolvedEnv);
      mainPage = await context.newPage();
      await ensureAuthenticatedSession(mainPage, resolvedEnv, { selectBranch: true });

      reports = new ReportsPage(mainPage, resolvedEnv);

      const { currentDate } = getCurrentDateTimeLabels();
      const { client, services } = resolvedEnv.sharedTestData;
      const existing = loadRunState(resolvedEnv.key);

      if (
        existing &&
        existing.appointment.dateLabel === currentDate &&
        existing.invoice.invoiceNo &&
        !existing.invoice.isEdited
      ) {
        sharedRunState = existing;
        targetInvoiceNo = existing.invoice.invoiceNo;
        expectedCashAmount = existing.billing.cashPaid ?? existing.billing.grandTotal ?? 0;
        return;
      }

      // Bootstrap a fresh unedited invoice if no unedited invoice exists yet for Today.
      const appt = new AppointmentPage(mainPage, resolvedEnv);
      const quickSale = new QuickSalePage(mainPage, resolvedEnv);
      const invoice = new InvoicePage(mainPage, resolvedEnv);

      const booked = await appt.bookAndEditTwoServices();
      await mainPage.waitForTimeout(1_500);
      for (let attempt = 0; attempt < 3; attempt++) {
        const popup = await appt.openCalendarEventPopup({
          clientName: client.name,
          serviceName: services.primary.name,
          timeSlot: booked.primarySlot,
          appointmentId: appt.lastCreatedAppointmentId,
        });
        if (!popup.processingVisible && popup.raiseSaleVisible) {
          break;
        }
        await appt.closeSummaryPopup();
        await mainPage.waitForTimeout(2_000);
      }
      await appt.clickRaiseSaleFromPopup();
      await quickSale.waitForLoaded({ mode: 'ap', expectedMinRows: 2 });

      const qsDetails = await quickSale.getDetails();
      const payable = await quickSale.getPayableAmount();
      if (payable >= 0.05) {
        await quickSale.setCashAmount(qsDetails.grandTotal);
      }

      const invoiceUrl = await quickSale.checkout();
      await invoice.waitForLoaded();
      const invDetails = await invoice.getDetails();

      sharedRunState = createRunState(resolvedEnv);
      updateRunState(sharedRunState, {
        appointment: {
          dateLabel: currentDate,
          timeSlot: booked.primarySlot,
          services: [
            {
              name: services.primary.name,
              staff: services.primary.staff,
              resource: services.primary.resource,
              timeSlot: booked.primarySlot,
              price: booked.primaryPrice,
            },
            {
              name: services.secondary.name,
              staff: services.secondary.staff,
              resource: services.secondary.resource,
              timeSlot: booked.secondarySlot,
              price: booked.secondaryPrice,
            },
          ],
        },
        billing: {
          quickSaleUrl: qsDetails.currentUrl,
          subTotal: invDetails.netAmount || qsDetails.subTotal,
          tax: qsDetails.taxAmount,
          grandTotal: invDetails.grandTotal,
          cashPaid: invDetails.amountPaid || invDetails.grandTotal,
          payableAmount: invDetails.outstanding,
        },
        invoice: {
          invoiceNo: invDetails.billNumber,
          invoiceUrl,
          isEdited: false,
        },
      });
      saveRunState(sharedRunState);

      targetInvoiceNo = invDetails.billNumber;
      expectedCashAmount = invDetails.amountPaid || invDetails.grandTotal;
    });

    test.afterAll(async () => {
      if (editTabPage && !editTabPage.isClosed()) {
        await editTabPage.close().catch(() => { });
      }
      await context?.close().catch(() => {});
    });

    test(
      '[TS_08][TC_24] @smoke Verify Sales List report updates bill count, total value, and lists the checked-out invoice with Edit action',
      async ({ resolvedEnv }) => {
        const { client } = resolvedEnv.sharedTestData;

        await reports.navigateViaSidebar();
        await reports.selectReportType('Sales List');
        await reports.clickView();

        const summary = await reports.getSalesListSummary();
        expect(summary.billCount).toBeGreaterThanOrEqual(1);
        expect(summary.totalBillValue).toBeGreaterThan(0);

        const matches = await reports.findSalesRows({ refNo: targetInvoiceNo });
        expect(matches.length, `Invoice "${targetInvoiceNo}" missing in Sales List`).toBeGreaterThan(0);

        const row = matches[0];
        expect(row.customer).toContain(client.mobile);
        expect(row.paymentMode).toMatch(/Cash/i);
        expect(row.grossTotal).toMatch(/\d/);
        expect(row.actionText).toMatch(/Edit/i);
      }
    );

    test(
      "[TS_08][TC_25] @smoke [Smoke Rule 2.C.1] Verify 'Action' column for the generated invoice in Reports -> Sales List displays 'Edit' (and not 'Unprocessing')",
      async ({ resolvedEnv }, testInfo) => {
        const smokeAlert = createSmokeAlertHelper(mainPage, testInfo, resolvedEnv);

        await smokeAlert('2.C.1', async () => {
          const matches = await reports.findSalesRows({ refNo: targetInvoiceNo });
          expect(
            matches.length,
            `Invoice "${targetInvoiceNo}" missing from Reports -> Sales List`
          ).toBeGreaterThan(0);

          const invoiceRow = matches[0];
          expect(invoiceRow.actionText).not.toMatch(/Unprocessing/i);
          expect(invoiceRow.actionText).toMatch(/Edit/i);
          expect(invoiceRow.hasEditAction).toBe(true);
        });
      }
    );

    test(
      '[TS_08][TC_26] @regression Verify filtering Sales List using the search by invoice no input field',
      async ({ resolvedEnv }) => {
        const { client } = resolvedEnv.sharedTestData;

        await reports.filterByInvoiceNo(targetInvoiceNo);
        const filteredRows = await reports.getSalesListRows();
        expect(filteredRows.length).toBeGreaterThanOrEqual(1);

        const targetRow = filteredRows.find((r) =>
          r.refNo.toLowerCase().includes(targetInvoiceNo.toLowerCase())
        );
        expect(targetRow, `Expected filtered table to contain "${targetInvoiceNo}"`).toBeDefined();
        expect(targetRow!.customer).toContain(client.mobile);
        for (const r of filteredRows) {
          expect(r.refNo.toLowerCase()).toContain(targetInvoiceNo.toLowerCase());
        }
      }
    );

    test(
      '[TS_08][TC_27] @regression Verify clicking Edit on an invoice in Sales List opens Quick Sale edit invoice mode in a new tab',
      async ({ resolvedEnv }) => {
        const { client, services } = resolvedEnv.sharedTestData;

        editTabPage = await reports.clickEditForInvoice(targetInvoiceNo);
        editQuickSale = new QuickSalePage(editTabPage, resolvedEnv);
        editInvoice = new InvoicePage(editTabPage, resolvedEnv);

        await editQuickSale.waitForLoaded({ mode: 'bill', expectedMinRows: 2 });

        const details = await editQuickSale.getDetails();
        expect(details.isEditMode).toBe(true);
        expect(details.currentUrl).toMatch(/\/product\/feature\/quicksale_new\/[^/]+\/bill/i);
        expect(details.customerMobile || details.fullText).toContain(client.mobile);
        expect(details.lineItems.some((i) => i.serviceName.toLowerCase().includes(services.primary.name.toLowerCase()))).toBe(true);
        expect(details.lineItems.some((i) => i.serviceName.toLowerCase().includes(services.secondary.name.toLowerCase()))).toBe(true);
      }
    );

    test(
      '[TS_09][TC_28] @regression Verify Edit Invoice displays the one-time edit warning banner, locked service dropdowns, and prior payment notice',
      async () => {
        expect(editTabPage).not.toBeNull();
        await editTabPage!.bringToFront();

        await expect(editQuickSale.warningBanner).toBeVisible({ timeout: 10_000 });
        await expect(editQuickSale.previousPaymentsNote).toBeVisible({ timeout: 10_000 });

        const details = await editQuickSale.getDetails();
        expect(details.warningText).toMatch(/only once|affect reports/i);
        expect(details.previousPaymentsNoteText).toMatch(/Previous payments will remain unchanged/i);

        const existingLocked = await editQuickSale.verifyExistingServicesLocked();
        expect(existingLocked).toBe(true);
        if ((await editQuickSale.addServiceButton.count()) > 0) {
          await expect(editQuickSale.addServiceButton).toBeVisible();
        }

        const carriedCash = await editQuickSale.getCashAmount();
        const payable = await editQuickSale.getPayableAmount();
        expect(carriedCash).toBeGreaterThan(0);
        if (expectedCashAmount > 0) {
          expect(carriedCash).toBeCloseTo(expectedCashAmount, 1);
        }
        expect(payable).toBeLessThan(0.05);
      }
    );

    test(
      '[TS_09][TC_29] @regression Verify submitting Checkout in Edit Invoice preserves prior Cash payment and completes the bill correction',
      async () => {
        expect(editTabPage).not.toBeNull();
        await editTabPage!.bringToFront();

        const correctedUrl = await editQuickSale.checkout();
        await editInvoice.waitForLoaded();

        expect(correctedUrl).toMatch(/\/product\/feature\/invoice\/[^/]+\/pl/i);
        updateRunState(sharedRunState, {
          invoice: {
            correctedInvoiceUrl: correctedUrl,
            isEdited: true,
          },
        });
        saveRunState(sharedRunState);
      }
    );

    test(
      "[TS_10][TC_30] @regression Verify edited invoice displays the red '(Corrected Bill)' badge alongside preserved bill number, items, and totals",
      async ({ resolvedEnv }) => {
        expect(editTabPage).not.toBeNull();
        await editTabPage!.bringToFront();

        const correctedDetails = await editInvoice.getDetails();
        const { client, services } = resolvedEnv.sharedTestData;

        await expect(editInvoice.correctedBillBadge).toBeVisible({ timeout: 10_000 });
        expect(correctedDetails.isCorrectedBill).toBe(true);
        expect(correctedDetails.billNumber).toBe(targetInvoiceNo);

        InvoicePage.assertMatchesBooking(correctedDetails, {
          customerName: client.name,
          customerMobile: client.mobile,
          services: [
            { name: services.primary.name, staff: services.primary.staff },
            { name: services.secondary.name, staff: services.secondary.staff },
          ],
        });

        await editTabPage!.close();
        editTabPage = null;
      }
    );

    test(
      '[TS_10][TC_31] @regression Verify invoice cannot be edited a second time after a Corrected Bill has been generated',
      async () => {
        await mainPage.bringToFront();
        await reports.goto();
        await reports.selectReportType('Sales List');
        await reports.filterByInvoiceNo(targetInvoiceNo);

        const check = await reports.verifySecondEditBlocked(targetInvoiceNo);
        const editRemainsBlocked =
          !check.editButtonVisible || !check.editButtonEnabled || Boolean(check.blockedNotice);
        expect(editRemainsBlocked).toBe(true);
      }
    );
  });
});
