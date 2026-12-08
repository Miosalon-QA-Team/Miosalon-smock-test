import { expect, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import { dismissBlockingOverlays, installOverlayGuards } from '../utils/overlayGuards';

export interface AddedServiceInfo {
  name: string;
  durationText: string;
  price: number;
}

export interface StaffAssignResult {
  selectedOptionText: string;
  hadOutsideWorkHoursBadge: boolean;
}

export interface AppointmentSummaryTotals {
  itemTotal: number;
  tax: number;
  checkoutTotal: number;
  serviceLinesText: string;
}

export interface AppointmentPopupDetails {
  headerTitle: string;
  serviceName: string;
  servicePrice: string;
  time: string;
  serviceDuration: string;
  stylist: string;
  resource: string;
  bookingType: string;
  paymentStatus: string;
  processingVisible: boolean;
  editVisible: boolean;
  raiseSaleVisible: boolean;
  freezeVisible: boolean;
  cancelVisible: boolean;
  printVisible: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatMinutesToTimeLabel(totalMins: number): string {
  const clamped = ((totalMins % (24 * 60)) + 24 * 60) % (24 * 60);
  const hours24 = Math.floor(clamped / 60);
  const mins = clamped % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${String(mins).padStart(2, '0')} ${period}`;
}

function normalizeTimeFlexRegex(timeStr: string): RegExp {
  const m = timeStr.trim().match(/^0?(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) {
    return new RegExp(escapeRegExp(timeStr.trim()), 'i');
  }
  return new RegExp(`\\b0?${Number(m[1])}:${m[2]}\\s*${m[3]}\\b`, 'i');
}

function parseCurrencyAmount(text: string): number {
  const cleaned = text.replace(/,/g, '');
  const m = cleaned.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

/**
 * Page Object Model for MioSalon Appointment Calendar, New/Edit Appointment, Appointment Summary,
 * and Appointment Summary Card Popup (`TS_03` & `TS_04`: `TC_04`–`TC_14`).
 */
export class AppointmentPage {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;
  lastCreatedAppointmentId?: string;

  readonly calendarPlusButton: Locator;
  readonly newAppointmentMenuItem: Locator;
  readonly newBlockTimeMenuItem: Locator;
  readonly calendarEvents: Locator;
  readonly calendarStaffHeaders: Locator;

  readonly appointmentModal: Locator;
  readonly servicePackageModal: Locator;
  readonly appointmentModalHeading: Locator;
  readonly servicePackageModalHeading: Locator;
  readonly activeModalHeading: Locator;
  readonly clientSearchInput: Locator;
  readonly clientTypeaheadItems: Locator;
  readonly clientNoResultsLink: Locator;
  readonly clientSummaryCard: Locator;
  readonly bookingDateInput: Locator;
  readonly startTimeInput: Locator;
  readonly serviceTabButton: Locator;
  readonly packageTabButton: Locator;
  readonly purchasedPackageButton: Locator;
  readonly emptyBookingPrompt: Locator;
  readonly serviceSearchInput: Locator;
  readonly serviceRows: Locator;
  readonly checkAllAvailabilityButton: Locator;
  readonly proceedAppointmentButton: Locator;
  readonly confirmMultipleBookingButton: Locator;
  readonly validationErrors: Locator;
  readonly saveButton: Locator;
  readonly updateButton: Locator;
  readonly cancelButton: Locator;
  readonly successToast: Locator;

  readonly summaryPopupModal: Locator;
  readonly summaryPopupTitle: Locator;
  readonly summaryPopupProcessingLabel: Locator;
  readonly summaryPopupEditButton: Locator;
  readonly summaryPopupRaiseSaleButton: Locator;
  readonly summaryPopupFreezeButton: Locator;
  readonly summaryPopupCancelButton: Locator;
  readonly summaryPopupPrintButton: Locator;
  readonly summaryPopupCloseButton: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.calendarPlusButton = page.locator('#newAddButton i.fa-plus-circle').first();
    this.newAppointmentMenuItem = page
      .locator(
        '#newBooking, .newAddButtonDropdowns button:has-text("New Appointment"), .newAddButtonDropdowns button:has-text("New Booking")'
      )
      .locator('visible=true')
      .first();
    this.newBlockTimeMenuItem = page
      .locator('#blockTime, .newAddButtonDropdowns button:has-text("New Block Time")')
      .locator('visible=true')
      .first();
    this.calendarEvents = page.locator('.fc-event');
    this.calendarStaffHeaders = page.locator('th.fc-resource-cell');

    this.appointmentModal = page.locator('#addCalenderNew');
    this.servicePackageModal = page.locator('#add_service-package');
    this.appointmentModalHeading = page
      .locator('#addCalenderNew .modal-title')
      .locator('visible=true')
      .first();
    this.servicePackageModalHeading = page
      .locator('#add_service-package .modal-title')
      .locator('visible=true')
      .first();
    this.activeModalHeading = this.servicePackageModalHeading
      .or(this.appointmentModalHeading)
      .first();

    this.clientSearchInput = page
      .locator('#addCalenderNew input.mio-client-input__input-field')
      .locator('visible=true')
      .first();
    this.clientTypeaheadItems = page.locator(
      '#addCalenderNew ul.dropdown-menu[typeahead-popup] li a'
    );
    this.clientNoResultsLink = page
      .locator('#addCalenderNew [ng-if="noResults"] a, #addCalenderNew a:has-text("Add Client")')
      .locator('visible=true')
      .first();
    this.clientSummaryCard = page
      .locator(
        '#addCalenderNew .mio-selected-customer-card[ng-show="show_customer_info"], #addCalenderNew [ng-show="show_customer_info"]'
      )
      .first();

    this.bookingDateInput = page
      .locator('#add_service-package #booking-date, #addCalenderNew #booking-date')
      .locator('visible=true')
      .first();
    this.startTimeInput = page
      .locator('#add_service-package #start_time, #addCalenderNew #start_time')
      .locator('visible=true')
      .first();

    this.serviceTabButton = page
      .locator('#addCalenderNew button[ng-click*="service-tab"]')
      .locator('visible=true')
      .first();
    this.packageTabButton = page
      .locator('#addCalenderNew button[ng-click*="package-tab"]')
      .locator('visible=true')
      .first();
    this.purchasedPackageButton = page
      .locator('#addCalenderNew button[ng-click*="purchased"], #addCalenderNew button:has-text("Purchased Package")')
      .locator('visible=true')
      .first();
    this.emptyBookingPrompt = page
      .locator('#addCalenderNew')
      .getByText(/Choose a Service, Package, or Purchased Package to continue booking/i)
      .locator('visible=true')
      .first();

    this.serviceSearchInput = page
      .locator('#add_service-package input.mio-add-service__search-input')
      .locator('visible=true')
      .first();
    this.serviceRows = page.locator('#add_service-package .mio-service-row-item');
    this.checkAllAvailabilityButton = page
      .locator('#add_service-package button:has-text("Check All Availability")')
      .locator('visible=true')
      .first();
    this.proceedAppointmentButton = page
      .locator('#add_service-package #btn-create-appointment, button#btn-create-appointment')
      .locator('visible=true')
      .first();
    this.confirmMultipleBookingButton = page
      .locator('.modal button')
      .filter({ hasText: /^\s*Confirm Multiple Booking\s*$/i })
      .locator('visible=true')
      .first();

    this.validationErrors = page
      .locator('#add_service-package .error, #addCalenderNew .error, [data-notify="container"].alert-danger')
      .locator('visible=true');

    this.saveButton = page
      .locator('#addCalenderNew button[ng-click*="createAppointment"], #addCalenderNew button:has-text("Save")')
      .locator('visible=true')
      .first();
    this.updateButton = page
      .locator('#addCalenderNew button[ng-click*="updateAppointment"], #addCalenderNew button:has-text("Update")')
      .locator('visible=true')
      .first();
    this.cancelButton = page
      .locator('#addCalenderNew button:has-text("Cancel"), #addCalenderNew .modal-close, #add_service-package .modal-close')
      .locator('visible=true')
      .first();
    this.successToast = page
      .locator('[data-notify="container"], .toast-success, .alert-success')
      .locator('visible=true');

    this.summaryPopupModal = page.locator('#modal-calendar1');
    this.summaryPopupTitle = page.locator('#modal-calendar1 .modal-title').locator('visible=true').first();
    this.summaryPopupProcessingLabel = page
      .locator('#modal-calendar1 label')
      .filter({ hasText: /^\s*Processing\s*$/i })
      .locator('visible=true')
      .first();
    this.summaryPopupEditButton = page
      .locator('#modal-calendar1 button:has-text("Edit")')
      .locator('visible=true')
      .first();
    this.summaryPopupRaiseSaleButton = page
      .locator('#modal-calendar1 button:has-text("Raise Sale")')
      .locator('visible=true')
      .first();
    this.summaryPopupFreezeButton = page
      .locator('#modal-calendar1 button:has-text("Freeze")')
      .locator('visible=true')
      .first();
    this.summaryPopupCancelButton = page
      .locator('#modal-calendar1 button:has-text("Cancel Appointment")')
      .locator('visible=true')
      .first();
    this.summaryPopupPrintButton = page
      .locator('#modal-calendar1 button:has-text("Print")')
      .locator('visible=true')
      .first();
    this.summaryPopupCloseButton = page
      .locator('#modal-calendar1 .modal-close')
      .locator('visible=true')
      .first();
  }

  /** Ensures overlay guards are installed and Calendar is ready before interacting. */
  async ensureCalendarReady(): Promise<void> {
    await installOverlayGuards(this.page);
    await dismissBlockingOverlays(this.page);
    await this.calendarStaffHeaders.first().waitFor({ state: 'visible', timeout: 20_000 });
    await this.page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => { });
    await this.syncCalendarEventAttributes();
  }

  /** Reads FullCalendar `fcSeg.event` identifiers for all rendered `.fc-event` nodes without clicking any card. */
  private async readCalendarEventKeys(): Promise<
    Array<{ eventId: string; appointId: string; isSaleBar: boolean; text: string }>
  > {
    return this.page
      .evaluate(() => {
        const jq = (window as unknown as {
          jQuery?: (el: Element) => { data: () => { fcSeg?: { event?: Record<string, unknown> } } };
        }).jQuery;
        return Array.from(document.querySelectorAll('.fc-event')).map((el) => {
          const ev = jq ? jq(el).data()?.fcSeg?.event : undefined;
          return {
            eventId: ev?.id ? String(ev.id) : '',
            appointId: ev?.appointid ? String(ev.appointid) : '',
            isSaleBar: el.classList.contains('saleBar'),
            text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
          };
        });
      })
      .catch(() => []);
  }

  /** Stamps `data-mio-appointid` / `data-mio-eventid` onto rendered `.fc-event` cards for deterministic matching. */
  async syncCalendarEventAttributes(): Promise<void> {
    await this.page
      .evaluate(() => {
        const jq = (window as unknown as {
          jQuery?: (el: Element) => { data: () => { fcSeg?: { event?: Record<string, unknown> } } };
        }).jQuery;
        if (!jq) return;
        document.querySelectorAll('.fc-event').forEach((el) => {
          const ev = jq(el).data()?.fcSeg?.event;
          if (!ev) return;
          if (ev.appointid) {
            el.setAttribute('data-mio-appointid', String(ev.appointid));
          }
          if (ev.id) {
            el.setAttribute('data-mio-eventid', String(ev.id));
          }
        });
      })
      .catch(() => { });
  }

  /**
   * Computes a current 15-minute start slot on Today's date without inspecting, opening, or deleting
   * any existing Calendar appointments (MioSalon supports multiple appointments at the same time).
   * Caps late-night runs so primary + secondary services stay within Today's 24-hour grid.
   */
  getCurrentStartTimeSlot(now: Date = new Date()): string {
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const roundedMins = Math.ceil(nowMins / 15) * 15;
    const { primary, secondary } = this.resolvedEnv.sharedTestData.services;
    const combinedMins = (primary.durationMins || 60) + (secondary.durationMins || 60);
    const maxStartMins = Math.max(0, Math.floor((23 * 60 + 45 - combinedMins) / 15) * 15);
    return formatMinutesToTimeLabel(Math.min(roundedMins, maxStartMins));
  }

  /** Opens `+ -> New Appointment` (or `New Booking` on Dev) and waits for `#addCalenderNew`. */
  async openNewAppointment(): Promise<void> {
    this.lastCreatedAppointmentId = undefined;
    await this.ensureCalendarReady();

    for (let attempt = 0; attempt < 3; attempt++) {
      await dismissBlockingOverlays(this.page);
      await this.calendarPlusButton.click();
      const menuVisible = await this.newAppointmentMenuItem
        .waitFor({ state: 'visible', timeout: 2_500 })
        .then(() => true)
        .catch(() => false);
      if (!menuVisible) {
        continue;
      }

      await expect(this.newBlockTimeMenuItem).toBeVisible();
      await this.newAppointmentMenuItem.click();

      const modalOpened = await this.appointmentModal
        .waitFor({ state: 'visible', timeout: 5_000 })
        .then(() => true)
        .catch(() => false);
      if (modalOpened) {
        break;
      }
    }

    await this.appointmentModal.waitFor({ state: 'visible', timeout: 10_000 });
    await expect(this.clientSearchInput).toBeVisible();
  }

  /** Returns the `#start_time` input inside whichever modal (`#add_service-package` or `#addCalenderNew`) is currently on top. */
  private async getActiveStartTimeInput(): Promise<Locator> {
    const inServiceModal = this.page
      .locator('#add_service-package #start_time')
      .locator('visible=true')
      .first();
    if ((await inServiceModal.count()) > 0) {
      return inServiceModal;
    }
    return this.startTimeInput;
  }

  /** Sets `#start_time` inside the open New Appointment or Edit Appointment modal (must run before Staff/Resource selection). */
  async setStartTime(timeLabel: string): Promise<string> {
    const timeRegex = normalizeTimeFlexRegex(timeLabel);
    const activeInput = await this.getActiveStartTimeInput();

    for (let attempt = 0; attempt < 2; attempt++) {
      await dismissBlockingOverlays(this.page);
      await activeInput.waitFor({ state: 'visible', timeout: 10_000 });
      await activeInput.click();

      const timeList = this.page.locator('.ui-timepicker-list').locator('visible=true').first();
      const listVisible = await timeList
        .waitFor({ state: 'visible', timeout: 1_500 })
        .then(() => true)
        .catch(() => false);

      if (listVisible) {
        const matchingOption = timeList.locator('li').filter({ hasText: timeRegex }).first();
        if ((await matchingOption.count()) > 0) {
          const picked = await matchingOption
            .scrollIntoViewIfNeeded({ timeout: 3_000 })
            .then(() => matchingOption.click({ timeout: 3_000 }))
            .then(() => true)
            .catch(() => false);
          if (picked) {
            await this.page.waitForTimeout(250);
            return (await activeInput.inputValue()).trim();
          }
        }
      }
    }

    await dismissBlockingOverlays(this.page);
    await activeInput.fill(timeLabel);
    await activeInput.dispatchEvent('input');
    await activeInput.dispatchEvent('change');
    await activeInput.press('Tab');
    await this.page.waitForTimeout(250);
    return (await activeInput.inputValue()).trim();
  }

  /** Types a mobile number/name into the Client field and retries if an async overlay steals focus from Angular typeahead. */
  async searchClient(query: string): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      await dismissBlockingOverlays(this.page);
      await this.clientSearchInput.waitFor({ state: 'visible', timeout: 10_000 });
      await this.clientSearchInput.click();
      await this.clientSearchInput.fill('');
      await this.clientSearchInput.fill(query);
      await this.clientSearchInput.dispatchEvent('input');
      await this.clientSearchInput.dispatchEvent('keyup');

      const appeared = await Promise.any([
        this.clientTypeaheadItems.locator('visible=true').first().waitFor({ state: 'visible', timeout: 4_500 }),
        this.clientNoResultsLink.waitFor({ state: 'visible', timeout: 4_500 }),
      ])
        .then(() => true)
        .catch(() => false);

      if (appeared) {
        await this.page.waitForTimeout(250);
        return;
      }
    }
  }

  /** Searches a registered client by mobile number, selects the matching typeahead row, and waits for client summary card. */
  async selectRegisteredClient(
    mobile: string = this.resolvedEnv.sharedTestData.client.mobile
  ): Promise<string> {
    const mobilePattern = new RegExp(escapeRegExp(mobile), 'i');

    for (let attempt = 0; attempt < 3; attempt++) {
      await this.searchClient(mobile);

      const matchingOption = this.clientTypeaheadItems
        .filter({ hasText: mobilePattern })
        .locator('visible=true')
        .first();
      const clicked = await matchingOption
        .waitFor({ state: 'visible', timeout: 4_000 })
        .then(() => matchingOption.click({ timeout: 4_000 }))
        .then(() => true)
        .catch(() => false);

      if (clicked) {
        break;
      }
      if (attempt === 2) {
        await matchingOption.waitFor({ state: 'visible', timeout: 5_000 });
        await matchingOption.click();
      }
    }

    await this.clientSummaryCard.waitFor({ state: 'visible', timeout: 10_000 });
    return (await this.clientSummaryCard.innerText()).replace(/\s+/g, ' ').trim();
  }

  /** Searches an unregistered mobile number and verifies no client summary loads and `+ Add Client` appears. */
  async verifyUnregisteredClient(mobile: string): Promise<void> {
    await this.searchClient(mobile);
    await expect(this.clientNoResultsLink).toBeVisible({ timeout: 10_000 });
    await expect(this.clientSummaryCard).toBeHidden();
  }

  /** Opens the `Service` catalog view (`#add_service-package`). */
  async openServiceCatalog(): Promise<void> {
    if (await this.servicePackageModal.isVisible().catch(() => false)) {
      await this.serviceRows.first().waitFor({ state: 'visible', timeout: 10_000 });
      return;
    }

    await this.serviceTabButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.serviceTabButton.click();
    await this.servicePackageModal.waitFor({ state: 'visible', timeout: 15_000 });
    await this.serviceRows.locator('visible=true').first().waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Adds a service from `#add_service-package` by name (matching `"Hair Cut"` and `"Hair Cut vp"`). */
  async addService(serviceName: string): Promise<AddedServiceInfo> {
    await this.openServiceCatalog();

    const nameRegex = new RegExp(`^\\s*${escapeRegExp(serviceName)}(?:\\s|$)`, 'i');
    let row = this.serviceRows
      .filter({
        has: this.page.locator('.mio-service-name-text').filter({ hasText: nameRegex }),
      })
      .locator('visible=true')
      .first();

    if ((await row.count()) === 0) {
      await this.serviceSearchInput.fill(serviceName);
      await this.serviceSearchInput.dispatchEvent('input');
      await this.page.waitForTimeout(300);
      row = this.serviceRows
        .filter({
          has: this.page.locator('.mio-service-name-text').filter({ hasText: nameRegex }),
        })
        .locator('visible=true')
        .first();
    }

    await row.waitFor({ state: 'visible', timeout: 10_000 });

    const info = await row.evaluate((el) => {
      const name = (el.querySelector('.mio-service-name-text')?.textContent ?? '').trim();
      const durationText = (el.querySelector('.mio-service-duration-text')?.textContent ?? '').trim();
      const rawText = (el.textContent ?? '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const strippedDuration = rawText.replace(/\d+\s*mins?/gi, '');
      const nums = strippedDuration.match(/\d+(?:\.\d+)?/g) ?? [];
      const price = nums.length > 0 ? Number(nums[nums.length - 1]) : 0;
      return { name, durationText, price };
    });

    const addBtn = row.locator('button:has-text("Add"), a:has-text("Add")').locator('visible=true').first();
    const availResponse = this.page
      .waitForResponse(
        (res) =>
          res.url().includes('/getAvailableStaffDetails') && res.request().method() === 'POST',
        { timeout: 4_000 }
      )
      .catch(() => null);

    await addBtn.click();

    await row.locator('button:has-text("+"), button:has-text("-")').first().waitFor({
      state: 'visible',
      timeout: 5_000,
    });
    await availResponse;
    await this.page.waitForTimeout(200);

    if ((await this.serviceSearchInput.inputValue().catch(() => '')) !== '') {
      await this.serviceSearchInput.fill('');
      await this.serviceSearchInput.dispatchEvent('input');
    }

    return info;
  }

  /** Returns the number of added service cards currently rendered in `#add_service-package`. */
  async getServiceCardCount(): Promise<number> {
    return this.page.locator('#add_service-package select[id^="service_staff_"]').count();
  }

  /**
   * Assigns Staff (and Resource if available) on the `serviceIndex`-th service card (`0`-based)
   * using MioSalon's `bootstrap-select` dropdowns.
   * MioSalon supports multiple appointments at the same time, so staff/resources are selected
   * directly without inspecting the Calendar or shifting `#start_time`.
   */
  async assignServiceStaffAndResource(
    serviceIndex: number,
    staffName: string,
    resourceName?: string
  ): Promise<StaffAssignResult> {
    const staffBox = this.page
      .locator('#add_service-package .bootstrap-select')
      .filter({ has: this.page.locator(`#service_staff_${serviceIndex}`) })
      .first();

    let selectedOptionText = '';
    let hadOutsideWorkHoursBadge = false;

    for (let attempt = 0; attempt < 3; attempt++) {
      await dismissBlockingOverlays(this.page);
      const staffToggle = staffBox.locator('button.dropdown-toggle').first();
      await staffToggle.waitFor({ state: 'visible', timeout: 10_000 });
      const alreadyOpen = await staffBox.evaluate((el) => el.classList.contains('open')).catch(() => false);
      if (!alreadyOpen) {
        await staffToggle.click();
      }

      const staffMenu = staffBox.locator('ul.dropdown-menu').first();
      const menuVisible = await staffMenu
        .waitFor({ state: 'visible', timeout: 4_000 })
        .then(() => true)
        .catch(() => false);
      if (!menuVisible) {
        if (attempt === 2) {
          throw new Error(`Staff dropdown did not open for service card ${serviceIndex}`);
        }
        continue;
      }

      const menuText = (await staffMenu.innerText()).trim();
      hadOutsideWorkHoursBadge = /outside\s+work\s+hours/i.test(menuText);

      const exactStaffPattern = new RegExp(`^\\s*${escapeRegExp(staffName)}(?:\\s|$)`, 'i');
      let staffOption = staffMenu
        .locator('li a')
        .filter({ has: this.page.locator('.mio-sb-name').filter({ hasText: exactStaffPattern }) })
        .first();

      if ((await staffOption.count()) === 0) {
        staffOption = staffMenu
          .locator('li a')
          .filter({ hasText: new RegExp(`\\b${escapeRegExp(staffName)}\\b`, 'i') })
          .first();
      }

      const optionDisabled = await staffOption.getAttribute('aria-disabled').catch(() => null);
      if (optionDisabled === 'true') {
        await staffToggle.click().catch(() => { });
        if (attempt < 2) {
          await this.page.waitForTimeout(400);
          continue;
        }
        throw new Error(
          `Staff "${staffName}" is disabled on service card ${serviceIndex}`
        );
      }

      const picked = await staffOption
        .waitFor({ state: 'visible', timeout: 3_000 })
        .then(async () => {
          selectedOptionText = (await staffOption.innerText()).replace(/\s+/g, ' ').trim();
          await staffOption.click({ timeout: 3_000 });
          return true;
        })
        .catch(() => false);

      if (picked) {
        await this.page.waitForTimeout(300);
        break;
      }
      if (attempt === 2) {
        await staffOption.waitFor({ state: 'visible', timeout: 5_000 });
        await staffOption.click();
      }
    }

    if (resourceName) {
      const resBox = this.page
        .locator('#add_service-package .bootstrap-select')
        .filter({ has: this.page.locator(`#service_resource_${serviceIndex}`) })
        .first();

      const resToggle = resBox.locator('button.dropdown-toggle').first();
      if (await resToggle.isVisible().catch(() => false)) {
        for (let attempt = 0; attempt < 3; attempt++) {
          await dismissBlockingOverlays(this.page);
          const resAlreadyOpen = await resBox.evaluate((el) => el.classList.contains('open')).catch(() => false);
          if (!resAlreadyOpen) {
            await resToggle.click();
          }
          const resMenu = resBox.locator('ul.dropdown-menu').first();
          const resMenuVisible = await resMenu
            .waitFor({ state: 'visible', timeout: 4_000 })
            .then(() => true)
            .catch(() => false);
          if (!resMenuVisible) {
            continue;
          }

          const exactResPattern = new RegExp(`^\\s*${escapeRegExp(resourceName)}(?:\\s|$)`, 'i');
          let resOption = resMenu
            .locator('li a')
            .filter({ has: this.page.locator('.mio-sb-name').filter({ hasText: exactResPattern }) })
            .first();

          if ((await resOption.count()) === 0) {
            resOption = resMenu
              .locator('li a')
              .filter({ hasText: new RegExp(`\\b${escapeRegExp(resourceName)}\\b`, 'i') })
              .first();
          }

          if ((await resOption.count()) === 0) {
            await resToggle.click().catch(() => { });
            if (attempt < 2) {
              await this.page.waitForTimeout(400);
              continue;
            }
            break;
          }

          const resPicked = await resOption
            .waitFor({ state: 'visible', timeout: 3_000 })
            .then(() => resOption.click({ timeout: 3_000 }))
            .then(() => true)
            .catch(() => false);
          if (resPicked) {
            await this.page.waitForTimeout(300);
            break;
          }
        }
      }
    }

    return { selectedOptionText, hadOutsideWorkHoursBadge };
  }

  /** Returns the time slot range text rendered on the `serviceIndex`-th service card (e.g. `"5:00 PM - 5:30 PM"`). */
  async getServiceCardTimeSlot(serviceIndex: number): Promise<string> {
    const staffSelect = this.page.locator(`#service_staff_${serviceIndex}`);
    const slotText = await staffSelect.evaluate((el) => {
      let cur: Element | null = el.parentElement;
      for (let depth = 0; depth < 6 && cur; depth++) {
        const text = (cur.textContent ?? '').replace(/\s+/g, ' ').trim();
        const match = text.match(/\b(\d{1,2}:\d{2}\s*[AP]M\s*-\s*\d{1,2}:\d{2}\s*[AP]M)\b/i);
        if (match) return match[1];
        cur = cur.parentElement;
      }
      return '';
    });
    return slotText.trim();
  }

  /** Clicks `Proceed Appointment` without waiting for navigation/summary transition (useful for negative validation checks). */
  async clickProceedAppointment(): Promise<void> {
    await this.proceedAppointmentButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.proceedAppointmentButton.click();
  }

  /** Clicks `Proceed Appointment`, confirms `Confirm Multiple Booking` if prompted, and waits for `Appointment Summary` (`#addCalenderNew`). */
  async proceedToAppointmentSummary(): Promise<AppointmentSummaryTotals> {
    await this.clickProceedAppointment();

    // If staff or resource already has a booking in this slot, MioSalon prompts "Confirm Multiple Booking".
    await Promise.race([
      this.confirmMultipleBookingButton.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => { }),
      this.servicePackageModal.waitFor({ state: 'hidden', timeout: 3_000 }).catch(() => { }),
    ]);

    if (await this.confirmMultipleBookingButton.isVisible().catch(() => false)) {
      await this.confirmMultipleBookingButton.click();
      await this.confirmMultipleBookingButton.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => { });
    }

    await this.servicePackageModal.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => { });
    await this.appointmentModal.waitFor({ state: 'visible', timeout: 15_000 });
    await expect(this.appointmentModal).toContainText(/Appointment Summary/i, { timeout: 15_000 });
    await this.saveButton.or(this.updateButton).first().waitFor({ state: 'visible', timeout: 15_000 });
    return this.getAppointmentSummaryTotals();
  }

  /** Parses `Item Total`, `Tax`, and `Checkout` amounts from the visible `Appointment Summary` modal. */
  async getAppointmentSummaryTotals(): Promise<AppointmentSummaryTotals> {
    const summaryText = (await this.appointmentModal.innerText()).replace(/\s+/g, ' ').trim();
    const itemMatch = summaryText.match(/Item\s*Total\s*:\s*[^\d]*([\d,]+(?:\.\d+)?)/i);
    const taxMatch = summaryText.match(/Tax\s*:\s*[^\d]*([\d,]+(?:\.\d+)?)/i);
    const checkoutMatch = summaryText.match(/Checkout\s*-\s*[^\d]*([\d,]+(?:\.\d+)?)/i);

    return {
      itemTotal: itemMatch ? parseCurrencyAmount(itemMatch[1]) : 0,
      tax: taxMatch ? parseCurrencyAmount(taxMatch[1]) : 0,
      checkoutTotal: checkoutMatch ? parseCurrencyAmount(checkoutMatch[1]) : 0,
      serviceLinesText: summaryText,
    };
  }

  /** Clicks `Save` on `Appointment Summary`, confirms green success toast, and captures the created appointment ID. */
  async saveNewAppointment(): Promise<string> {
    const beforeKeys = await this.readCalendarEventKeys();
    const knownEventIds = new Set(beforeKeys.map((k) => k.eventId).filter(Boolean));
    const knownAppointIds = new Set(beforeKeys.map((k) => k.appointId).filter(Boolean));

    await this.saveButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.saveButton.click();

    const toast = this.page
      .locator('[data-notify="container"], .toast, .alert-success, [role="alert"]')
      .filter({ hasText: /Appointment created successfully/i })
      .first();
    await toast.waitFor({ state: 'visible', timeout: 15_000 });
    const toastMessage = (await toast.innerText()).replace(/\s+/g, ' ').trim();

    await toast.locator('[data-notify="dismiss"], button.close').first().click({ force: true }).catch(() => { });
    await this.appointmentModal.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => { });
    await this.calendarStaffHeaders.first().waitFor({ state: 'visible', timeout: 15_000 });

    await expect
      .poll(
        async () => {
          const afterKeys = await this.readCalendarEventKeys();
          const newEntry = afterKeys.find(
            (k) =>
              !k.isSaleBar &&
              ((k.appointId && !knownAppointIds.has(k.appointId)) ||
                (k.eventId && !knownEventIds.has(k.eventId)))
          );
          if (newEntry?.appointId) {
            this.lastCreatedAppointmentId = newEntry.appointId;
            return true;
          }
          return false;
        },
        { timeout: 6_000, intervals: [250, 400, 600] }
      )
      .toBe(true)
      .catch(() => { });

    await this.syncCalendarEventAttributes();
    return toastMessage;
  }

  /** Clicks `Update` on `Appointment Summary`, confirms green success toast, and returns to Calendar. */
  async updateAppointment(): Promise<string> {
    await this.updateButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.updateButton.click();

    const toast = this.page
      .locator('[data-notify="container"], .toast, .alert-success, [role="alert"]')
      .filter({ hasText: /Appointment updated successfully/i })
      .first();
    await toast.waitFor({ state: 'visible', timeout: 15_000 });
    const toastMessage = (await toast.innerText()).replace(/\s+/g, ' ').trim();

    await toast.locator('[data-notify="dismiss"], button.close').first().click({ force: true }).catch(() => { });
    await this.appointmentModal.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => { });
    await this.calendarStaffHeaders.first().waitFor({ state: 'visible', timeout: 15_000 });
    await this.page.waitForTimeout(500);
    await this.syncCalendarEventAttributes();
    return toastMessage;
  }

  /** Locates a Calendar `.fc-event` block matching client name, service name, optional start time, and optional appointmentId. */
  findCalendarEventCard(criteria: {
    clientName?: string;
    serviceName: string;
    timeSlot?: string;
    appointmentId?: string;
    includePaid?: boolean;
  }): Locator {
    const baseSelector = criteria.includePaid ? '.fc-event' : '.fc-event:not(.saleBar)';
    const scopedSelector = criteria.appointmentId
      ? `${baseSelector}[data-mio-appointid="${criteria.appointmentId}"]`
      : baseSelector;

    let locator = this.page.locator(scopedSelector).filter({
      hasText: new RegExp(escapeRegExp(criteria.serviceName), 'i'),
    });

    if (criteria.clientName) {
      locator = locator.filter({
        hasText: new RegExp(escapeRegExp(criteria.clientName), 'i'),
      });
    }

    if (criteria.timeSlot) {
      const startPart = criteria.timeSlot.split('-')[0].trim();
      if (startPart) {
        locator = locator.filter({ hasText: normalizeTimeFlexRegex(startPart) });
      }
    }

    return locator.locator('visible=true').last();
  }

  /** Clicks a Calendar appointment card and waits for the `#modal-calendar1` summary card popup. */
  async openCalendarEventPopup(criteria: {
    clientName?: string;
    serviceName: string;
    timeSlot?: string;
    appointmentId?: string;
  }): Promise<AppointmentPopupDetails> {
    await this.ensureCalendarReady();

    const fallbackCard = this.findCalendarEventCard({
      clientName: criteria.clientName,
      serviceName: criteria.serviceName,
      timeSlot: criteria.timeSlot,
    });
    await fallbackCard.waitFor({ state: 'visible', timeout: 15_000 });
    await this.syncCalendarEventAttributes();

    const targetAppointId = criteria.appointmentId ?? this.lastCreatedAppointmentId;
    let card = fallbackCard;
    if (targetAppointId) {
      const exactCard = this.findCalendarEventCard({
        ...criteria,
        appointmentId: targetAppointId,
      });
      if ((await exactCard.count()) > 0) {
        card = exactCard;
      }
    }

    await card.scrollIntoViewIfNeeded();
    await card.click();

    await this.summaryPopupModal.waitFor({ state: 'visible', timeout: 10_000 });
    await this.summaryPopupTitle.waitFor({ state: 'visible', timeout: 5_000 });
    await this.summaryPopupCancelButton
      .or(this.summaryPopupEditButton)
      .first()
      .waitFor({ state: 'visible', timeout: 5_000 })
      .catch(() => { });
    await this.page.waitForTimeout(250);
    return this.getSummaryPopupDetails();
  }

  /** Reads all structured fields and action-button visibility from the open `#modal-calendar1` popup. */
  async getSummaryPopupDetails(): Promise<AppointmentPopupDetails> {
    await this.summaryPopupModal.waitFor({ state: 'visible', timeout: 10_000 });

    const headerTitle = (await this.summaryPopupTitle.innerText()).replace(/\s+/g, ' ').trim();
    const detailRows = await this.summaryPopupModal
      .locator('ul.appoint-details li')
      .evaluateAll((items) =>
        items.map((li) => {
          const label = (li.querySelector('.name')?.textContent ?? '').trim();
          const spans = Array.from(li.querySelectorAll('span'));
          const value = spans.length > 0 ? (spans[spans.length - 1].textContent ?? '').trim() : '';
          return { label, value };
        })
      );

    const findValue = (labelNeedle: RegExp): string =>
      detailRows.find((r) => labelNeedle.test(r.label))?.value ?? '';

    const processingVisible =
      (await this.summaryPopupProcessingLabel.count()) > 0 &&
      (await this.summaryPopupProcessingLabel.first().isVisible().catch(() => false));

    return {
      headerTitle,
      serviceName: findValue(/service\s*name/i),
      servicePrice: findValue(/service\s*price/i),
      time: findValue(/^time$/i),
      serviceDuration: findValue(/service\s*duration/i),
      stylist: findValue(/stylist/i),
      resource: findValue(/resource/i),
      bookingType: findValue(/booking\s*type/i),
      paymentStatus: findValue(/payment\s*status/i),
      processingVisible,
      editVisible: await this.summaryPopupEditButton.isVisible().catch(() => false),
      raiseSaleVisible: await this.summaryPopupRaiseSaleButton.isVisible().catch(() => false),
      freezeVisible: await this.summaryPopupFreezeButton.isVisible().catch(() => false),
      cancelVisible: await this.summaryPopupCancelButton.isVisible().catch(() => false),
      printVisible: await this.summaryPopupPrintButton.isVisible().catch(() => false),
    };
  }

  /** Closes the open `#modal-calendar1` summary popup cleanly. */
  async closeSummaryPopup(): Promise<void> {
    if (await this.summaryPopupModal.isVisible().catch(() => false)) {
      await this.summaryPopupCloseButton.click();
      await this.summaryPopupModal.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => { });
    }
  }

  /** Clicks `Edit` inside `#modal-calendar1` and waits for `#add_service-package` (`Edit Appointment`). */
  async clickEditFromPopup(): Promise<void> {
    await this.summaryPopupEditButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.summaryPopupEditButton.click();

    await this.summaryPopupModal.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => { });
    await this.servicePackageModal.waitFor({ state: 'visible', timeout: 15_000 });
    await this.serviceRows.locator('visible=true').first().waitFor({ state: 'visible', timeout: 15_000 });
  }

  /** Clicks `Raise Sale` inside `#modal-calendar1` to open Quick Sale billing. */
  async clickRaiseSaleFromPopup(): Promise<void> {
    await this.summaryPopupRaiseSaleButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.summaryPopupRaiseSaleButton.click();
  }

  /** Closes any open New/Edit Appointment modal cleanly (used after negative validation tests). */
  async dismissOpenModals(): Promise<void> {
    for (const modal of [this.servicePackageModal, this.appointmentModal, this.summaryPopupModal]) {
      if (await modal.isVisible().catch(() => false)) {
        const closeBtn = modal.locator('.modal-close, button:has-text("Cancel")').locator('visible=true').first();
        if ((await closeBtn.count()) > 0) {
          await closeBtn.click({ force: true }).catch(() => { });
          await modal.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => { });
        }
      }
    }
  }

  /**
   * Boots a complete two-service booking (`primary` + sequential `secondary`) on Today's Calendar
   * for shared test customer `client.mobile` (`9940810382`). Useful for Stage 4/5 standalone runs.
   */
  async bookAndEditTwoServices(): Promise<{
    startTime: string;
    primarySlot: string;
    secondarySlot: string;
    primaryPrice: number;
    secondaryPrice: number;
    totals: AppointmentSummaryTotals;
  }> {
    const { client, services } = this.resolvedEnv.sharedTestData;

    await this.ensureCalendarReady();
    const startTime = this.getCurrentStartTimeSlot();

    await this.openNewAppointment();
    await this.selectRegisteredClient(client.mobile);
    await this.setStartTime(startTime);

    const primaryAdded = await this.addService(services.primary.name);
    const primarySlot = (await this.getServiceCardTimeSlot(0)) || startTime;
    await this.assignServiceStaffAndResource(0, services.primary.staff, services.primary.resource);
    await this.proceedToAppointmentSummary();
    await this.saveNewAppointment();

    // Give MioSalon backend a short moment to finalize async appointment creation before clicking Edit.
    await this.page.waitForTimeout(1_500);
    for (let attempt = 0; attempt < 3; attempt++) {
      const popup = await this.openCalendarEventPopup({
        clientName: client.name,
        serviceName: services.primary.name,
        timeSlot: primarySlot,
      });
      if (!popup.processingVisible && popup.editVisible) {
        break;
      }
      await this.closeSummaryPopup();
      await this.page.waitForTimeout(2_000);
    }
    await this.clickEditFromPopup();

    const secondaryAdded = await this.addService(services.secondary.name);
    const secondarySlot = await this.getServiceCardTimeSlot(1);
    await this.assignServiceStaffAndResource(
      1,
      services.secondary.staff,
      services.secondary.resource
    );
    const totals = await this.proceedToAppointmentSummary();
    await this.updateAppointment();

    return {
      startTime,
      primarySlot,
      secondarySlot,
      primaryPrice: primaryAdded.price,
      secondaryPrice: secondaryAdded.price,
      totals,
    };
  }
}
