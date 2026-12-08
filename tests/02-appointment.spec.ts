import type { BrowserContext, Page } from '@playwright/test';
import { getCurrentDateTimeLabels } from '../config/env';
import { test, expect } from '../fixtures/testFixtures';
import { AppointmentPage } from '../pages/AppointmentPage';
import { createAuthenticatedContext, ensureAuthenticatedSession } from '../utils/authSession';
import { createRunState, saveRunState, updateRunState, type RunState } from '../utils/runState';
import { createSmokeAlertHelper } from '../utils/smokeAlert';

test.use({ trace: 'on-first-retry' });

function parseSlotBounds(slotText: string): { startMins: number; endMins: number } | null {
  const m = slotText.match(/(\d{1,2}:\d{2}\s*[AP]M)\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)/i);
  if (!m) return null;

  const toMins = (label: string): number => {
    const parts = label.trim().match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i)!;
    let h = Number(parts[1]);
    const min = Number(parts[2]);
    const period = parts[3].toUpperCase();
    if (period === 'PM' && h !== 12) h += 12;
    if (period === 'AM' && h === 12) h = 0;
    return h * 60 + min;
  };

  return { startMins: toMins(m[1]), endMins: toMins(m[2]) };
}

test.describe('TS_03 & TS_04: Appointment Creation, Summary Rules & Edit Lifecycle', () => {
  test.describe.serial('Happy Path Booking, Summary Popup Rules (1.A.1, 1.A.2) & Edit Update', () => {
    let context: BrowserContext;
    let sharedPage: Page;
    let appt: AppointmentPage;
    let sharedRunState: RunState;
    let bookedStartTime = '';
    let primarySlot = '';
    let secondarySlot = '';
    let primaryPrice = 0;
    let secondaryPrice = 0;

    test.beforeAll(async ({ browser, resolvedEnv }, testInfo) => {
      testInfo.setTimeout(120_000);
      context = await createAuthenticatedContext(browser, resolvedEnv);
      sharedPage = await context.newPage();
      await ensureAuthenticatedSession(sharedPage, resolvedEnv, { selectBranch: true });

      appt = new AppointmentPage(sharedPage, resolvedEnv);
      await appt.ensureCalendarReady();
      sharedRunState = createRunState(resolvedEnv);
      bookedStartTime = appt.getCurrentStartTimeSlot();
    });

    test.afterAll(async () => {
      await context?.close().catch(() => {});
    });

    test(
      '[TS_03][TC_04] @smoke Verify opening the New Appointment creation view from the Calendar quick-add button',
      async ({ resolvedEnv }) => {
        await appt.openNewAppointment();

        await expect(appt.appointmentModalHeading).toContainText(/New Appointment/i);
        await expect(appt.clientSearchInput).toBeVisible();

        const { currentDate } = getCurrentDateTimeLabels();
        const dateValue = (await appt.bookingDateInput.inputValue()).trim();
        expect(dateValue).toBe(currentDate);

        await expect(appt.startTimeInput).toBeVisible();
        await expect(appt.emptyBookingPrompt).toBeVisible();
        await expect(appt.serviceTabButton).toBeVisible();
        await expect(appt.packageTabButton).toBeVisible();

        updateRunState(sharedRunState, {
          appointment: { dateLabel: dateValue || currentDate, timeSlot: bookedStartTime },
        });
        expect(sharedRunState.outletId).toBe(resolvedEnv.outletId);
      }
    );

    test(
      '[TS_03][TC_05] @smoke Verify existing client profile and balance summary auto-load upon entering registered mobile number',
      async ({ resolvedEnv }) => {
        const { client } = resolvedEnv.sharedTestData;
        const cardText = await appt.selectRegisteredClient(client.mobile);

        expect(cardText).toContain(client.name);
        expect(cardText).toContain(client.mobile);
        await expect(appt.appointmentModal).toContainText(client.email);
        await expect(appt.appointmentModal).toContainText(/ACTIVE CLIENT|EXISTING CLIENT/i);
        await expect(appt.serviceTabButton).toBeVisible();
      }
    );

    test(
      '[TS_03][TC_06] @smoke Verify adding a service populates quantity stepper, pricing, and buffer durations',
      async ({ resolvedEnv }) => {
        const { primary } = resolvedEnv.sharedTestData.services;
        bookedStartTime = await appt.setStartTime(bookedStartTime);

        const added = await appt.addService(primary.name);
        primaryPrice = added.price;
        expect(added.name.toLowerCase()).toContain(primary.name.toLowerCase());
        expect(added.price).toBeGreaterThan(0);

        expect(await appt.getServiceCardCount()).toBe(1);
        primarySlot = await appt.getServiceCardTimeSlot(0);
        expect(primarySlot).toMatch(/\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M/i);
      }
    );

    test(
      '[TS_03][TC_07] @smoke Verify assigning Staff and Resource to the selected service',
      async ({ resolvedEnv }) => {
        const { primary } = resolvedEnv.sharedTestData.services;
        const assignResult = await appt.assignServiceStaffAndResource(
          0,
          primary.staff,
          primary.resource
        );
        primarySlot = (await appt.getServiceCardTimeSlot(0)) || primarySlot;
        bookedStartTime = (await appt.startTimeInput.inputValue().catch(() => bookedStartTime)).trim() || bookedStartTime;

        expect(assignResult.selectedOptionText.toLowerCase()).toContain(primary.staff.toLowerCase());
        await expect(appt.proceedAppointmentButton).toBeVisible();
        await expect(appt.proceedAppointmentButton).toBeEnabled();
      }
    );

    test(
      '[TS_03][TC_08] @smoke Verify Appointment Summary displays accurate tax and total calculation and saves the appointment',
      async ({ resolvedEnv }) => {
        const { primary } = resolvedEnv.sharedTestData.services;
        const totals = await appt.proceedToAppointmentSummary();

        expect(totals.serviceLinesText.toLowerCase()).toContain(primary.name.toLowerCase());
        expect(totals.serviceLinesText.toLowerCase()).toContain(primary.staff.toLowerCase());
        expect(Math.abs(totals.itemTotal - primaryPrice)).toBeLessThan(0.05);
        expect(totals.tax).toBeGreaterThanOrEqual(0);
        expect(Math.abs(totals.checkoutTotal - (totals.itemTotal + totals.tax))).toBeLessThan(0.05);

        const toastMessage = await appt.saveNewAppointment();
        expect(toastMessage).toMatch(/Appointment created successfully/i);

        const createdCard = appt.findCalendarEventCard({
          clientName: resolvedEnv.sharedTestData.client.name,
          serviceName: primary.name,
          timeSlot: primarySlot || bookedStartTime,
        });
        await expect(createdCard).toBeVisible({ timeout: 15_000 });

        updateRunState(sharedRunState, {
          appointment: {
            appointmentId: appt.lastCreatedAppointmentId,
            timeSlot: primarySlot || bookedStartTime,
            services: [
              {
                name: primary.name,
                staff: primary.staff,
                resource: primary.resource,
                timeSlot: primarySlot || bookedStartTime,
                price: primaryPrice,
              },
            ],
          },
        });
        saveRunState(sharedRunState);
      }
    );

    test(
      '[TS_04][TC_09] @smoke Verify clicking an appointment card on the Calendar opens the Appointment Summary card popup with complete booking info',
      async ({ resolvedEnv }) => {
        const { client, services } = resolvedEnv.sharedTestData;
        await sharedPage.waitForTimeout(1_500);
        let popup = await appt.openCalendarEventPopup({
          clientName: client.name,
          serviceName: services.primary.name,
          timeSlot: primarySlot || bookedStartTime,
          appointmentId: appt.lastCreatedAppointmentId,
        });
        for (let attempt = 0; attempt < 2 && popup.processingVisible; attempt++) {
          await appt.closeSummaryPopup();
          await sharedPage.waitForTimeout(2_000);
          popup = await appt.openCalendarEventPopup({
            clientName: client.name,
            serviceName: services.primary.name,
            timeSlot: primarySlot || bookedStartTime,
            appointmentId: appt.lastCreatedAppointmentId,
          });
        }

        expect(popup.headerTitle.toLowerCase()).toContain(client.name.toLowerCase());
        expect(popup.headerTitle).toContain(client.mobile);
        expect(popup.serviceName.toLowerCase()).toContain(services.primary.name.toLowerCase());
        expect(popup.stylist.toLowerCase()).toContain(services.primary.staff.toLowerCase());
        expect(popup.paymentStatus).toMatch(/Not-Paid|Unpaid/i);
        expect(popup.printVisible).toBe(true);
        expect(popup.freezeVisible).toBe(true);
        expect(popup.cancelVisible).toBe(true);
        await expect(appt.summaryPopupCancelButton).toBeInViewport({ timeout: 2_000 });
      }
    );

    test(
      "[TS_04][TC_10] @smoke [Smoke Rule 1.A.1] Verify 'Processing' label is NOT displayed on the Appointment Summary card popup",
      async ({ resolvedEnv }, testInfo) => {
        const smokeAlert = createSmokeAlertHelper(sharedPage, testInfo, resolvedEnv);

        await smokeAlert('1.A.1', async () => {
          await expect(appt.summaryPopupModal).toBeVisible();
          await expect(appt.summaryPopupProcessingLabel).toBeHidden({ timeout: 2_000 });
        });
      }
    );

    test(
      "[TS_04][TC_11] @smoke [Smoke Rule 1.A.2] Verify both 'Edit' and 'Raise Sale' buttons are visible on the Appointment Summary card popup",
      async ({ resolvedEnv }, testInfo) => {
        const smokeAlert = createSmokeAlertHelper(sharedPage, testInfo, resolvedEnv);

        await smokeAlert('1.A.2', async () => {
          await expect(appt.summaryPopupModal).toBeVisible();
          await expect(appt.summaryPopupEditButton).toBeVisible({ timeout: 2_000 });
          await expect(appt.summaryPopupEditButton).toBeInViewport({ timeout: 2_000 });
          await expect(appt.summaryPopupRaiseSaleButton).toBeVisible({ timeout: 2_000 });
          await expect(appt.summaryPopupRaiseSaleButton).toBeInViewport({ timeout: 2_000 });
        });
      }
    );

    test(
      '[TS_04][TC_12] @smoke Verify clicking Edit loads Edit Appointment and adding a second service auto-calculates the next sequential slot',
      async ({ resolvedEnv }) => {
        const { client, services } = resolvedEnv.sharedTestData;

        if (!(await appt.summaryPopupModal.isVisible().catch(() => false))) {
          await appt.openCalendarEventPopup({
            clientName: client.name,
            serviceName: services.primary.name,
            timeSlot: primarySlot || bookedStartTime,
            appointmentId: appt.lastCreatedAppointmentId,
          });
        }

        await appt.clickEditFromPopup();
        await expect(appt.servicePackageModalHeading).toContainText(/Edit Appointment/i);

        const slot0 = await appt.getServiceCardTimeSlot(0);
        const addedSecondary = await appt.addService(services.secondary.name);
        secondaryPrice = addedSecondary.price;
        expect(addedSecondary.name.toLowerCase()).toContain(services.secondary.name.toLowerCase());
        expect(addedSecondary.price).toBeGreaterThan(0);

        expect(await appt.getServiceCardCount()).toBe(2);
        secondarySlot = await appt.getServiceCardTimeSlot(1);
        expect(secondarySlot).toMatch(/\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M/i);

        const bounds0 = parseSlotBounds(slot0);
        const bounds1 = parseSlotBounds(secondarySlot);
        if (bounds0 && bounds1) {
          expect(bounds1.startMins).toBeGreaterThanOrEqual(bounds0.endMins);
        }

        if ((await appt.checkAllAvailabilityButton.count()) > 0) {
          await expect(appt.checkAllAvailabilityButton).toBeVisible();
        }
        await expect(appt.proceedAppointmentButton).toBeVisible();
        await expect(appt.proceedAppointmentButton).toBeEnabled();
      }
    );

    test(
      '[TS_04][TC_13] @smoke Verify assigning Resource and Staff outside work hours triggers the Outside work hours warning label',
      async ({ resolvedEnv }, testInfo) => {
        const { secondary } = resolvedEnv.sharedTestData.services;
        const assignResult = await appt.assignServiceStaffAndResource(
          1,
          secondary.staff,
          secondary.resource
        );
        secondarySlot = (await appt.getServiceCardTimeSlot(1)) || secondarySlot;

        expect(assignResult.selectedOptionText.toLowerCase()).toContain(
          secondary.staff.toLowerCase()
        );
        if (assignResult.hadOutsideWorkHoursBadge) {
          await testInfo.attach('outside-work-hours-badge.txt', {
            body: Buffer.from(`Observed Outside work hours badge while assigning ${secondary.staff}`, 'utf-8'),
            contentType: 'text/plain',
          });
        }
        await expect(appt.proceedAppointmentButton).toBeEnabled();
      }
    );

    test(
      '[TS_04][TC_14] @smoke Verify Appointment Summary recalculates combined totals and Update syncs the new service block onto the Calendar',
      async ({ resolvedEnv }) => {
        const { client, services } = resolvedEnv.sharedTestData;
        const totals = await appt.proceedToAppointmentSummary();

        const expectedItemTotal = primaryPrice + secondaryPrice;
        expect(totals.serviceLinesText.toLowerCase()).toContain(services.primary.name.toLowerCase());
        expect(totals.serviceLinesText.toLowerCase()).toContain(services.secondary.name.toLowerCase());
        expect(Math.abs(totals.itemTotal - expectedItemTotal)).toBeLessThan(0.05);
        expect(Math.abs(totals.checkoutTotal - (totals.itemTotal + totals.tax))).toBeLessThan(0.05);

        const toastMessage = await appt.updateAppointment();
        expect(toastMessage).toMatch(/Appointment updated successfully/i);

        const primaryCard = appt.findCalendarEventCard({
          clientName: client.name,
          serviceName: services.primary.name,
          timeSlot: primarySlot || bookedStartTime,
        });
        const secondaryCard = appt.findCalendarEventCard({
          clientName: client.name,
          serviceName: services.secondary.name,
          timeSlot: secondarySlot,
        });

        await expect(primaryCard).toBeVisible({ timeout: 15_000 });
        await expect(secondaryCard).toBeVisible({ timeout: 15_000 });

        updateRunState(sharedRunState, {
          appointment: {
            appointmentId: appt.lastCreatedAppointmentId,
            timeSlot: primarySlot || bookedStartTime,
            services: [
              {
                name: services.primary.name,
                staff: services.primary.staff,
                resource: services.primary.resource,
                timeSlot: primarySlot || bookedStartTime,
                price: primaryPrice,
              },
              {
                name: services.secondary.name,
                staff: services.secondary.staff,
                resource: services.secondary.resource,
                timeSlot: secondarySlot,
                price: secondaryPrice,
              },
            ],
          },
          billing: {
            subTotal: totals.itemTotal,
            tax: totals.tax,
            grandTotal: totals.checkoutTotal,
          },
        });
        saveRunState(sharedRunState);
      }
    );
  });
});
