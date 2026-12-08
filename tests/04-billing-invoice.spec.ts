import type { BrowserContext, Page } from '@playwright/test';
import { getCurrentDateTimeLabels } from '../config/env';
import { test, expect } from '../fixtures/testFixtures';
import { AppointmentPage } from '../pages/AppointmentPage';
import { InvoicePage, type InvoiceDetails } from '../pages/InvoicePage';
import { QuickSalePage, type QuickSaleDetails } from '../pages/QuickSalePage';
import { createAuthenticatedContext, ensureAuthenticatedSession } from '../utils/authSession';
import { createRunState, loadRunState, saveRunState, updateRunState, type RunState } from '../utils/runState';
import { createSmokeAlertHelper } from '../utils/smokeAlert';

test.use({ trace: 'on-first-retry' });

test.describe('TS_06 & TS_07: Quick Sale Billing, Partial Cash Check & Invoice Verification', () => {
  test.describe.serial('Raise Sale -> Billing Summary -> Checkout -> Invoice (Rules 2.A.1, 2.B.1)', () => {
    let context: BrowserContext;
    let sharedPage: Page;
    let appt: AppointmentPage;
    let quickSale: QuickSalePage;
    let invoice: InvoicePage;
    let sharedRunState: RunState;
    let quickSaleDetails: QuickSaleDetails | null = null;
    let invoiceDetails: InvoiceDetails | null = null;
    let billedGrandTotal = 0;

    test.beforeAll(async ({ browser, resolvedEnv }, testInfo) => {
      testInfo.setTimeout(120_000);
      context = await createAuthenticatedContext(browser, resolvedEnv);
      sharedPage = await context.newPage();
      await ensureAuthenticatedSession(sharedPage, resolvedEnv, { selectBranch: true });

      appt = new AppointmentPage(sharedPage, resolvedEnv);
      quickSale = new QuickSalePage(sharedPage, resolvedEnv);
      invoice = new InvoicePage(sharedPage, resolvedEnv);
      await appt.ensureCalendarReady();

      const { currentDate } = getCurrentDateTimeLabels();
      const { client, services } = resolvedEnv.sharedTestData;
      const existing = loadRunState(resolvedEnv.key);

      let reusedUnpaidBooking = false;
      if (
        existing &&
        existing.appointment.dateLabel === currentDate &&
        existing.appointment.services.length >= 2 &&
        !existing.invoice.invoiceNo
      ) {
        const candidateSlot = existing.appointment.services[0]?.timeSlot || existing.appointment.timeSlot;
        const card = appt.findCalendarEventCard({
          clientName: client.name,
          serviceName: services.primary.name,
          timeSlot: candidateSlot,
          appointmentId: existing.appointment.appointmentId,
        });
        if ((await card.count()) > 0 && (await card.isVisible().catch(() => false))) {
          const popup = await appt.openCalendarEventPopup({
            clientName: client.name,
            serviceName: services.primary.name,
            timeSlot: candidateSlot,
            appointmentId: existing.appointment.appointmentId,
          });
          if (popup.raiseSaleVisible) {
            sharedRunState = existing;
            reusedUnpaidBooking = true;
          } else {
            await appt.closeSummaryPopup();
          }
        }
      }

      if (!reusedUnpaidBooking) {
        const booked = await appt.bookAndEditTwoServices();
        sharedRunState = createRunState(resolvedEnv);
        updateRunState(sharedRunState, {
          appointment: {
            appointmentId: appt.lastCreatedAppointmentId,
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
            subTotal: booked.totals.itemTotal,
            tax: booked.totals.tax,
            grandTotal: booked.totals.checkoutTotal,
          },
          invoice: {
            invoiceNo: undefined,
            invoiceUrl: undefined,
            correctedInvoiceUrl: undefined,
            isEdited: false,
          },
        });
        saveRunState(sharedRunState);
      }
    });

    test.afterAll(async () => {
      await context?.close().catch(() => {});
    });

    test(
      '[TS_06][TC_17] @smoke Verify clicking Raise Sale from Appointment Details opens Quick Sale pre-populated with client and linked services',
      async ({ resolvedEnv }) => {
        const { client, services } = resolvedEnv.sharedTestData;
        const primarySlot = sharedRunState.appointment.services[0]?.timeSlot || sharedRunState.appointment.timeSlot;

        if (!(await appt.summaryPopupModal.isVisible().catch(() => false))) {
          await appt.page.waitForTimeout(1_500);
          for (let attempt = 0; attempt < 3; attempt++) {
            const popup = await appt.openCalendarEventPopup({
              clientName: client.name,
              serviceName: services.primary.name,
              timeSlot: primarySlot,
              appointmentId: sharedRunState.appointment.appointmentId ?? appt.lastCreatedAppointmentId,
            });
            if (!popup.processingVisible && popup.raiseSaleVisible) {
              break;
            }
            await appt.closeSummaryPopup();
            await appt.page.waitForTimeout(2_000);
          }
        }

        await expect(appt.summaryPopupRaiseSaleButton).toBeVisible();
        await expect(appt.summaryPopupRaiseSaleButton).toBeInViewport();
        await expect(appt.summaryPopupRaiseSaleButton).toBeEnabled();
        await appt.clickRaiseSaleFromPopup();

        await quickSale.waitForLoaded({
          mode: 'ap',
          expectedMinRows: sharedRunState.appointment.services.length,
        });

        quickSaleDetails = await quickSale.getDetails();
        expect(quickSaleDetails.currentUrl).toMatch(/\/product\/feature\/quicksale_new\/[^/]+\/ap/i);
        expect(quickSaleDetails.customerMobile || quickSaleDetails.fullText).toContain(client.mobile);
        expect(quickSaleDetails.lineItems.length).toBeGreaterThanOrEqual(2);

        updateRunState(sharedRunState, {
          billing: { quickSaleUrl: quickSaleDetails.currentUrl },
        });
        saveRunState(sharedRunState);
      }
    );

    test(
      '[TS_06][TC_18] @smoke [Smoke Rule 2.A.1] Verify Raise Sale navigates to Billing (Quick Sale) and accurately displays Customer, Service, Staff, and Price details',
      async ({ resolvedEnv }, testInfo) => {
        const smokeAlert = createSmokeAlertHelper(sharedPage, testInfo, resolvedEnv);
        const { client, services } = resolvedEnv.sharedTestData;

        await smokeAlert('2.A.1', async () => {
          quickSaleDetails = await quickSale.getDetails();
          QuickSalePage.assertMatchesAppointment(quickSaleDetails, {
            customerName: client.name,
            customerMobile: client.mobile,
            services: [
              { name: services.primary.name, staff: services.primary.staff },
              { name: services.secondary.name, staff: services.secondary.staff },
            ],
          });
        });
      }
    );

    test(
      '[TS_06][TC_19] @smoke Verify Quick Sale Billing Summary calculates Sub Total, Tax, Grand Total, and Cash payable balance accurately',
      async () => {
        quickSaleDetails = await quickSale.getDetails();
        expect(quickSaleDetails.subTotal).toBeGreaterThan(0);
        expect(quickSaleDetails.grandTotal).toBeGreaterThanOrEqual(quickSaleDetails.subTotal);
        expect(
          Math.abs(
            quickSaleDetails.grandTotal - (quickSaleDetails.subTotal + quickSaleDetails.taxAmount)
          )
        ).toBeLessThan(0.25);

        billedGrandTotal = quickSaleDetails.grandTotal;

        let cashAmount = await quickSale.getCashAmount();
        let payableAmount = await quickSale.getPayableAmount();
        if (Math.abs(cashAmount - billedGrandTotal) >= 0.05 || payableAmount >= 0.05) {
          const updated = await quickSale.setCashAmount(billedGrandTotal);
          cashAmount = updated.cashAmount;
          payableAmount = updated.payableAmount;
        }

        expect(Math.abs(cashAmount - billedGrandTotal)).toBeLessThan(0.05);
        expect(payableAmount).toBeLessThan(0.05);
        await expect(quickSale.checkoutButton).toBeEnabled();

        updateRunState(sharedRunState, {
          billing: {
            subTotal: quickSaleDetails.subTotal,
            tax: quickSaleDetails.taxAmount,
            grandTotal: quickSaleDetails.grandTotal,
            cashPaid: cashAmount,
            payableAmount,
          },
        });
        saveRunState(sharedRunState);
      }
    );

    test(
      '[TS_06][TC_21] @regression Verify Payable Amount updates dynamically when partial Cash amount is entered',
      async () => {
        const detailsBefore = await quickSale.getDetails();
        const total = detailsBefore.grandTotal || billedGrandTotal;
        const restoreAmount = (await quickSale.getCashAmount()) || total;
        const partialCash = total >= 250 ? 200 : Number((total / 2).toFixed(2));
        const expectedRemaining = Number((total - partialCash).toFixed(2));

        try {
          const afterPartial = await quickSale.setCashAmount(partialCash);
          expect(afterPartial.cashAmount).toBeCloseTo(partialCash, 1);
          expect(Math.abs(afterPartial.payableAmount - expectedRemaining)).toBeLessThan(1);
        } finally {
          const restored = await quickSale.setCashAmount(restoreAmount, { clearOtherModes: true });
          expect(restored.payableAmount).toBeLessThan(0.05);
        }
      }
    );

    test(
      '[TS_06][TC_20] @smoke Verify clicking Checkout with full Cash payment completes the sale and redirects to the Invoice screen',
      async () => {
        const details = await quickSale.getDetails();
        const total = details.grandTotal || billedGrandTotal;
        const currentPayable = await quickSale.getPayableAmount();
        if (currentPayable >= 0.05) {
          const adjusted = await quickSale.setCashAmount(total);
          expect(adjusted.payableAmount).toBeLessThan(0.05);
        }

        const invoiceUrl = await quickSale.checkout();
        await invoice.waitForLoaded();
        invoiceDetails = await invoice.getDetails();

        expect(invoiceUrl).toMatch(/\/product\/feature\/invoice\/[^/]+\/pl/i);
        expect(invoiceDetails.billNumber).toMatch(/[A-Z0-9\/_-]+/i);

        updateRunState(sharedRunState, {
          billing: {
            subTotal: invoiceDetails.netAmount || details.subTotal,
            tax: details.taxAmount,
            grandTotal: invoiceDetails.grandTotal || total,
            cashPaid: invoiceDetails.amountPaid || total,
            payableAmount: invoiceDetails.outstanding,
          },
          invoice: {
            invoiceNo: invoiceDetails.billNumber,
            invoiceUrl: invoiceDetails.currentUrl,
            isEdited: false,
          },
        });
        saveRunState(sharedRunState);
      }
    );

    test(
      '[TS_07][TC_22] @smoke Verify generated invoice displays exact outlet header, bill number, service rows, tax totals, and Cash payment status',
      async ({ resolvedEnv }) => {
        invoiceDetails = await invoice.getDetails();
        const { branch, services } = resolvedEnv.sharedTestData;

        if ((await invoice.thermalPrintButton.count()) > 0) {
          await expect(invoice.thermalPrintButton).toBeVisible();
        }
        if ((await invoice.printA4Button.count()) > 0) {
          await expect(invoice.printA4Button).toBeVisible();
        }
        if ((await invoice.actionsButton.count()) > 0) {
          await expect(invoice.actionsButton).toBeVisible();
        }

        const expectedOutletHints = [
          branch.name,
          resolvedEnv.username.split('@')[0],
        ];
        expect(
          expectedOutletHints.some((hint) =>
            invoiceDetails!.fullText.toLowerCase().includes(hint.toLowerCase())
          ),
          `Expected invoice header to match branch "${branch.name}" or account "${expectedOutletHints[1]}"`
        ).toBe(true);
        expect(invoiceDetails.billNumber).toBe(sharedRunState.invoice.invoiceNo);
        expect(invoiceDetails.billDateText.length).toBeGreaterThan(0);
        expect(invoiceDetails.items.length).toBeGreaterThanOrEqual(2);
        expect(
          invoiceDetails.items.some((r) =>
            r.itemName.toLowerCase().includes(services.primary.name.toLowerCase())
          )
        ).toBe(true);
        expect(
          invoiceDetails.items.some((r) =>
            r.itemName.toLowerCase().includes(services.secondary.name.toLowerCase())
          )
        ).toBe(true);

        expect(invoiceDetails.grandTotal).toBeGreaterThan(0);
        expect(invoiceDetails.amountPaid).toBeCloseTo(invoiceDetails.grandTotal, 1);
        expect(invoiceDetails.outstanding).toBeLessThan(0.05);

        const cashRow = invoiceDetails.paymentRows.find((p) => /cash/i.test(p.paymentMode));
        expect(cashRow, `Expected Cash row in Mode Of Payment: ${invoiceDetails.fullText}`).toBeDefined();
        expect(cashRow!.status).toMatch(/success/i);
        expect(cashRow!.amount).toBeCloseTo(invoiceDetails.grandTotal, 1);
      }
    );

    test(
      '[TS_07][TC_23] @smoke [Smoke Rule 2.B.1] Verify generated Invoice loads properly and accurately displays Customer Name, Mobile Number, and Service details',
      async ({ resolvedEnv }, testInfo) => {
        const smokeAlert = createSmokeAlertHelper(sharedPage, testInfo, resolvedEnv);
        const { client, services } = resolvedEnv.sharedTestData;

        await smokeAlert('2.B.1', async () => {
          invoiceDetails = await invoice.getDetails();
          InvoicePage.assertMatchesBooking(invoiceDetails, {
            customerName: client.name,
            customerMobile: client.mobile,
            services: [
              { name: services.primary.name, staff: services.primary.staff },
              { name: services.secondary.name, staff: services.secondary.staff },
            ],
          });
        });
      }
    );
  });
});
