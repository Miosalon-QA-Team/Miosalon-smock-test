import { getCurrentDateTimeLabels } from '../config/env';
import { test, expect } from '../fixtures/testFixtures';
import { ensureAuthenticatedSession } from '../utils/authSession';
import { createRunState, loadRunState, saveRunState, updateRunState, type RunState } from '../utils/runState';

test.use({ trace: 'on-first-retry' });

async function ensureAppointmentExistsForToday(
  page: Parameters<typeof ensureAuthenticatedSession>[0],
  resolvedEnv: Parameters<typeof ensureAuthenticatedSession>[1],
  appointmentPage: import('../pages/AppointmentPage').AppointmentPage
): Promise<RunState> {
  const { currentDate } = getCurrentDateTimeLabels();
  const existing = loadRunState(resolvedEnv.key);
  if (
    existing &&
    existing.appointment.dateLabel === currentDate &&
    existing.appointment.services.length >= 2
  ) {
    return existing;
  }

  const { client, services } = resolvedEnv.sharedTestData;
  await appointmentPage.ensureCalendarReady();
  const startTime = appointmentPage.getCurrentStartTimeSlot();

  await appointmentPage.openNewAppointment();
  await appointmentPage.selectRegisteredClient(client.mobile);
  await appointmentPage.setStartTime(startTime);

  const primaryAdded = await appointmentPage.addService(services.primary.name);
  const slot0 = await appointmentPage.getServiceCardTimeSlot(0);
  await appointmentPage.assignServiceStaffAndResource(
    0,
    services.primary.staff,
    services.primary.resource
  );
  await appointmentPage.proceedToAppointmentSummary();
  await appointmentPage.saveNewAppointment();

  await page.waitForTimeout(1_500);
  for (let attempt = 0; attempt < 3; attempt++) {
    const popup = await appointmentPage.openCalendarEventPopup({
      clientName: client.name,
      serviceName: services.primary.name,
      timeSlot: slot0 || startTime,
      appointmentId: appointmentPage.lastCreatedAppointmentId,
    });
    if (!popup.processingVisible && popup.editVisible) {
      break;
    }
    await appointmentPage.closeSummaryPopup();
    await page.waitForTimeout(2_000);
  }
  await appointmentPage.clickEditFromPopup();
  const secondaryAdded = await appointmentPage.addService(services.secondary.name);
  const slot1 = await appointmentPage.getServiceCardTimeSlot(1);
  await appointmentPage.assignServiceStaffAndResource(
    1,
    services.secondary.staff,
    services.secondary.resource
  );
  const totals = await appointmentPage.proceedToAppointmentSummary();
  await appointmentPage.updateAppointment();

  const state = createRunState(resolvedEnv);
  updateRunState(state, {
    appointment: {
      appointmentId: appointmentPage.lastCreatedAppointmentId,
      dateLabel: currentDate,
      timeSlot: slot0 || startTime,
      services: [
        {
          name: services.primary.name,
          staff: services.primary.staff,
          resource: services.primary.resource,
          timeSlot: slot0 || startTime,
          price: primaryAdded.price,
        },
        {
          name: services.secondary.name,
          staff: services.secondary.staff,
          resource: services.secondary.resource,
          timeSlot: slot1,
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
  saveRunState(state);
  return state;
}

test.describe('TS_05: Reports -> Appointment & Sales (Service List)', () => {
  test(
    '[TS_05][TC_15] @smoke Verify switching from Sales List to Service List displays all newly booked and edited unpaid services for Today',
    async ({ page, resolvedEnv, appointmentPage, reportsPage }) => {
      await ensureAuthenticatedSession(page, resolvedEnv, { selectBranch: true });
      const activeState = await ensureAppointmentExistsForToday(page, resolvedEnv, appointmentPage);

      await reportsPage.navigateViaSidebar();
      await reportsPage.selectReportType('Service List');
      await reportsPage.clickView();

      const summary = await reportsPage.getServiceListSummary();
      expect(summary.serviceCount).toBeGreaterThanOrEqual(activeState.appointment.services.length);
      expect(summary.totalValue).toBeGreaterThan(0);

      const { client } = resolvedEnv.sharedTestData;
      for (const svc of activeState.appointment.services) {
        const startTime = svc.timeSlot?.split('-')[0]?.trim();
        let matches = await reportsPage.findServiceRows({
          customerMobile: client.mobile,
          serviceName: svc.name,
          staffName: svc.staff,
          startTime,
          excludeCancelled: true,
        });
        if (matches.length === 0 && startTime) {
          matches = await reportsPage.findServiceRows({
            customerMobile: client.mobile,
            serviceName: svc.name,
            staffName: svc.staff,
            excludeCancelled: true,
          });
        }
        expect(
          matches.length,
          `Expected Service List row for ${client.mobile} / ${svc.name} / ${svc.staff}`
        ).toBeGreaterThan(0);

        const matchedRow = matches[0];
        expect(matchedRow.status).toMatch(/New/i);
        expect(matchedRow.paidStatus).toBe('Unpaid');
      }
    }
  );

  test(
    "[TS_05][TC_16] @smoke [Smoke Rule 1.B.1] Verify created appointment appears in Reports -> Service List and 'Paid Status' is 'Unpaid' (not 'Unprocessing')",
    async ({ page, resolvedEnv, appointmentPage, reportsPage, smokeAlert }) => {
      await ensureAuthenticatedSession(page, resolvedEnv, { selectBranch: true });
      const activeState = await ensureAppointmentExistsForToday(page, resolvedEnv, appointmentPage);

      await reportsPage.goto();
      await reportsPage.selectReportType('Service List');
      await reportsPage.clickView();

      const { client } = resolvedEnv.sharedTestData;

      await smokeAlert('1.B.1', async () => {
        for (const svc of activeState.appointment.services) {
          const startTime = svc.timeSlot?.split('-')[0]?.trim();
          let matches = await reportsPage.findServiceRows({
            customerMobile: client.mobile,
            serviceName: svc.name,
            staffName: svc.staff,
            startTime,
            excludeCancelled: true,
          });
          if (matches.length === 0 && startTime) {
            matches = await reportsPage.findServiceRows({
              customerMobile: client.mobile,
              serviceName: svc.name,
              staffName: svc.staff,
              excludeCancelled: true,
            });
          }

          expect(
            matches.length,
            `Missing appointment row in Service List for customer ${client.mobile}, service "${svc.name}", staff "${svc.staff}"`
          ).toBeGreaterThan(0);

          const latestRow = matches[0];
          expect(latestRow.paidStatus).not.toMatch(/Unprocessing/i);
          expect(latestRow.paidStatus).toBe('Unpaid');
        }
      });
    }
  );
});
