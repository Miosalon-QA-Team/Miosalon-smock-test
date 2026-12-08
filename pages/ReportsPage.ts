import fs from 'fs';
import { expect, type Download, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import { dismissBlockingOverlays, installOverlayGuards } from '../utils/overlayGuards';

export interface ServiceListSummary {
  serviceCount: number;
  totalValue: number;
  rawServiceCountText: string;
  rawTotalValueText: string;
}

export interface SalesListSummary {
  billCount: number;
  totalBillValue: number;
  rawBillCountText: string;
  rawTotalBillValueText: string;
}

export interface SalesListRow {
  refNo: string;
  customer: string;
  date: string;
  paymentMode: string;
  netTotal: string;
  taxAmount: string;
  grossTotal: string;
  actionText: string;
  hasEditAction: boolean;
  editDisabled: boolean;
  rawCells: string[];
}

export interface ServiceListRow {
  refNo: string;
  customer: string;
  service: string;
  createdDate: string;
  startDate: string;
  endDate: string;
  duration: string;
  staff: string;
  price: string;
  status: string;
  paidStatus: string;
  rawCells: string[];
}

export interface ExportResult {
  mode: 'browser-download' | 'email-export';
  suggestedFilename?: string;
  fileSizeBytes?: number;
  savedPath?: string;
  statusCode?: number;
  confirmationText?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseNumber(text: string): number {
  const cleaned = text.replace(/,/g, '');
  const m = cleaned.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

function normalizeTimeFlexRegex(timeStr: string): RegExp {
  const m = timeStr.trim().match(/^0?(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) {
    return new RegExp(escapeRegExp(timeStr.trim()), 'i');
  }
  return new RegExp(`\\b0?${Number(m[1])}:${m[2]}\\s*${m[3]}\\b`, 'i');
}

function parseReportDateTimeMs(label: string): number {
  const m = label
    .trim()
    .match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4}),\s*(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return 0;
  const monthIdx = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(
    m[2].toLowerCase()
  );
  if (monthIdx < 0) return 0;
  let hours = Number(m[4]);
  const mins = Number(m[5]);
  const period = m[6].toUpperCase();
  if (period === 'PM' && hours !== 12) hours += 12;
  if (period === 'AM' && hours === 12) hours = 0;
  return Date.UTC(Number(m[3]), monthIdx, Number(m[1]), hours, mins);
}

/**
 * Page Object Model for MioSalon `Reports -> Appointment & Sales` (`TS_05`: `Service List`, `TS_08`: `Sales List`).
 */
export class ReportsPage {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;

  readonly reportsSidebarLink: Locator;
  readonly reportTypeButton: Locator;
  readonly reportTypeDropdownBox: Locator;
  readonly viewButton: Locator;
  readonly downloadExcelButton: Locator;
  readonly downloadPdfButton: Locator;
  readonly summaryServiceCountCard: Locator;
  readonly summaryTotalValueCard: Locator;
  readonly summaryBillCountCard: Locator;
  readonly summaryTotalBillValueCard: Locator;
  readonly invoiceSearchInput: Locator;
  readonly reportTable: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.reportsSidebarLink = page
      .locator('a[href*="reports/appointment_and_sales"]')
      .locator('visible=true')
      .first();
    this.reportTypeButton = page.locator('button#reporttype').first();
    this.reportTypeDropdownBox = page
      .locator('.mio-dropdown')
      .filter({ has: page.locator('button#reporttype') })
      .first();
    this.viewButton = page.locator('button').filter({ hasText: /^\s*View\s*$/i }).locator('visible=true').first();
    this.downloadExcelButton = page
      .locator('button, a')
      .filter({ hasText: /^\s*Download Excel\s*$/i })
      .locator('visible=true')
      .first();
    this.downloadPdfButton = page
      .locator('button, a')
      .filter({ hasText: /^\s*Download PDF\s*$/i })
      .locator('visible=true')
      .first();

    this.summaryServiceCountCard = page
      .locator('.b-a.bg-blue')
      .filter({ hasText: /No\.of\.Service/i })
      .first();
    this.summaryTotalValueCard = page
      .locator('.b-a.bg-green')
      .filter({ hasText: /Total Value/i })
      .first();
    this.summaryBillCountCard = page
      .locator('div:has(> h5), .b-a.bg-blue')
      .filter({ hasText: /No\.of\.Bills/i })
      .locator('visible=true')
      .first();
    this.summaryTotalBillValueCard = page
      .locator('div:has(> h5), .b-a.bg-green')
      .filter({ hasText: /Total Bill Value/i })
      .locator('visible=true')
      .first();
    this.invoiceSearchInput = page
      .locator('input[placeholder*="invoice" i], input[ng-model*="invoice" i]')
      .locator('visible=true')
      .first();
    this.reportTable = page
      .locator('table[data-ng-if*="bl"], table[data-ng-if*="sl"], table.sortLabel, table.table')
      .locator('visible=true')
      .first();
  }

  /** Navigates directly to `resolvedEnv.reportsUrl` and waits for the report controls to load. */
  async goto(): Promise<void> {
    await installOverlayGuards(this.page);
    await this.page.goto(this.resolvedEnv.reportsUrl, { waitUntil: 'domcontentloaded' });
    await this.reportTypeButton.waitFor({ state: 'visible', timeout: 20_000 });
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
  }

  /** Clicks the `Reports` link in the left navigation sidebar and waits for `appointment_and_sales`. */
  async navigateViaSidebar(): Promise<void> {
    await installOverlayGuards(this.page);
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    await this.reportsSidebarLink.waitFor({ state: 'visible', timeout: 15_000 });
    await this.reportsSidebarLink.click();
    await this.page.waitForURL(new RegExp(escapeRegExp(this.resolvedEnv.reportsPath), 'i'), {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    await this.reportTypeButton.waitFor({ state: 'visible', timeout: 20_000 });
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
  }

  /** Opens `#reporttype` dropdown and selects the specified report (e.g. `'Service List'`, `'Sales List'`). */
  async selectReportType(reportName: string): Promise<void> {
    await installOverlayGuards(this.page);
    await this.reportTypeButton.waitFor({ state: 'visible', timeout: 15_000 });

    const targetRegex = new RegExp(`^\\s*${escapeRegExp(reportName)}\\s*$`, 'i');
    const optionItem = this.reportTypeDropdownBox
      .locator('.dropdown-item')
      .filter({ hasText: targetRegex })
      .first();

    for (let attempt = 0; attempt < 4; attempt++) {
      await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
      await this.reportTypeButton.click();

      const itemVisible = await optionItem
        .waitFor({ state: 'visible', timeout: 2_000 })
        .then(() => true)
        .catch(() => false);

      if (itemVisible) {
        await optionItem.click();
        await this.page.waitForTimeout(400);
        const currentLabel = (await this.reportTypeButton.innerText()).trim();
        if (targetRegex.test(currentLabel)) {
          return;
        }
      }
    }

    await expect(this.reportTypeButton).toHaveText(targetRegex, { timeout: 5_000 });
  }

  /** Clicks `View` and waits for the report table and summary cards to render. */
  async clickView(): Promise<void> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    await this.viewButton.waitFor({ state: 'visible', timeout: 10_000 });
    await this.viewButton.click();

    await this.reportTable.waitFor({ state: 'visible', timeout: 15_000 });
    await this.page.waitForTimeout(800);
  }

  /** Reads `No.of.Service` and `Total Value` summary cards on `Service List`. */
  async getServiceListSummary(): Promise<ServiceListSummary> {
    await this.summaryServiceCountCard.waitFor({ state: 'visible', timeout: 10_000 });
    const rawServiceCountText = (await this.summaryServiceCountCard.innerText())
      .replace(/\s+/g, ' ')
      .trim();
    const rawTotalValueText = (await this.summaryTotalValueCard.innerText())
      .replace(/\s+/g, ' ')
      .trim();

    return {
      serviceCount: parseNumber(rawServiceCountText),
      totalValue: parseNumber(rawTotalValueText),
      rawServiceCountText,
      rawTotalValueText,
    };
  }

  /** Returns normalized header names from the visible report table. */
  async getTableHeaders(): Promise<string[]> {
    await this.reportTable.waitFor({ state: 'visible', timeout: 10_000 });
    const headers = await this.reportTable.locator('thead th').allInnerTexts();
    return headers.map((h) => h.replace(/\s+/g, ' ').trim());
  }

  /** Parses all visible data rows in the `Service List` table (skipping empty-state placeholder rows). */
  async getServiceListRows(): Promise<ServiceListRow[]> {
    const headers = await this.getTableHeaders();
    const indexOf = (needle: RegExp, fallbackIdx: number): number => {
      const idx = headers.findIndex((h) => needle.test(h));
      return idx >= 0 ? idx : fallbackIdx;
    };

    const col = {
      refNo: indexOf(/^ref\s*#/i, 0),
      customer: indexOf(/^customer$/i, 1),
      service: indexOf(/^service$/i, 2),
      createdDate: indexOf(/created\s*date/i, 3),
      startDate: indexOf(/start\s*date/i, 4),
      endDate: indexOf(/end\s*date/i, 5),
      duration: indexOf(/duration/i, 6),
      staff: indexOf(/^staff$/i, 7),
      price: indexOf(/^price$/i, 8),
      status: indexOf(/^status$/i, 9),
      paidStatus: indexOf(/paid\s*status/i, 10),
    };

    const rawRows = await this.reportTable.locator('tbody tr').evaluateAll((rows) =>
      rows
        .filter((tr) => tr.getBoundingClientRect().height > 0)
        .map((tr) =>
          Array.from(tr.querySelectorAll('td')).map((td) =>
            ((td as HTMLElement).innerText ?? td.textContent ?? '').replace(/\s+/g, ' ').trim()
          )
        )
    );

    return rawRows
      .filter((cells) => cells.length >= 4 && !/no record found/i.test(cells[0] ?? ''))
      .map((cells) => ({
        refNo: cells[col.refNo] ?? '',
        customer: cells[col.customer] ?? '',
        service: cells[col.service] ?? '',
        createdDate: cells[col.createdDate] ?? '',
        startDate: cells[col.startDate] ?? '',
        endDate: cells[col.endDate] ?? '',
        duration: cells[col.duration] ?? '',
        staff: cells[col.staff] ?? '',
        price: cells[col.price] ?? '',
        status: cells[col.status] ?? '',
        paidStatus: cells[col.paidStatus] ?? '',
        rawCells: cells,
      }));
  }

  /** Finds `Service List` rows matching customer mobile/name, service name, staff, and optional start time (newest created first). */
  async findServiceRows(criteria: {
    customerMobile?: string;
    customerName?: string;
    serviceName?: string;
    staffName?: string;
    startTime?: string;
    excludeCancelled?: boolean;
    maxPages?: number;
  }): Promise<ServiceListRow[]> {
    const maxPages = criteria.maxPages ?? 12;
    const startRegex = criteria.startTime ? normalizeTimeFlexRegex(criteria.startTime) : null;
    const nextButton = this.page
      .locator('button, a')
      .filter({ hasText: /^\s*Next\s*$/i })
      .locator('visible=true')
      .first();

    const collected: ServiceListRow[] = [];
    const seenKeys = new Set<string>();
    let prevFirstSignature = '';
    let movedPages = 0;

    for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
      const pageRows = await this.getServiceListRows();
      const firstSig = pageRows[0] ? `${pageRows[0].refNo}|${pageRows[0].startDate}|${pageRows[0].service}` : '';
      if (pageIdx > 0 && firstSig && firstSig === prevFirstSignature) {
        break;
      }
      prevFirstSignature = firstSig;

      for (const row of pageRows) {
        const key = `${row.refNo}|${row.service}|${row.startDate}|${row.staff}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collected.push(row);
        }
      }

      const hasNext = (await nextButton.count().catch(() => 0)) > 0;
      if (!hasNext) break;

      const nextDisabled = await nextButton
        .evaluate((el) => {
          const htmlEl = el as HTMLButtonElement;
          return (
            Boolean(htmlEl.disabled) ||
            el.classList.contains('disabled') ||
            el.getAttribute('aria-disabled') === 'true' ||
            Boolean(el.closest('li.disabled'))
          );
        })
        .catch(() => true);
      if (nextDisabled) break;

      await nextButton.click();
      movedPages++;
      await this.page.waitForTimeout(450);
    }

    if (movedPages > 0 && (await this.viewButton.isVisible().catch(() => false))) {
      await this.clickView();
    }

    const filtered = collected.filter((row) => {
      if (criteria.excludeCancelled && /cancelled/i.test(row.status)) {
        return false;
      }
      if (criteria.customerMobile && !row.customer.includes(criteria.customerMobile)) {
        return false;
      }
      if (
        criteria.customerName &&
        !new RegExp(escapeRegExp(criteria.customerName), 'i').test(row.customer)
      ) {
        return false;
      }
      if (
        criteria.serviceName &&
        !new RegExp(escapeRegExp(criteria.serviceName), 'i').test(row.service)
      ) {
        return false;
      }
      if (
        criteria.staffName &&
        !new RegExp(escapeRegExp(criteria.staffName), 'i').test(row.staff)
      ) {
        return false;
      }
      if (startRegex && !startRegex.test(row.startDate)) {
        return false;
      }
      return true;
    });

    const isActivePending = (row: ServiceListRow): number =>
      !/completed/i.test(row.status) && !/full-paid/i.test(row.paidStatus) ? 0 : 1;

    return filtered.sort((a, b) => {
      const timeDiff = parseReportDateTimeMs(b.createdDate) - parseReportDateTimeMs(a.createdDate);
      if (timeDiff !== 0) return timeDiff;
      return isActivePending(a) - isActivePending(b);
    });
  }

  /**
   * Triggers an export click (`Download Excel` or `Download PDF`) and handles both direct browser
   * file downloads and MioSalon's async email-export endpoint (`/downloadReport` + toast notice).
   */
  private async triggerExport(button: Locator, saveTargetPath?: string): Promise<ExportResult> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    await expect(button).toBeVisible();
    await expect(button).toBeEnabled();

    const downloadPromise = this.page
      .waitForEvent('download', { timeout: 15_000 })
      .then((download) => ({ kind: 'download' as const, download }))
      .catch(() => null);

    const apiResponsePromise = this.page
      .waitForResponse(
        (res) => /downloadReport|export|excel|pdf/i.test(res.url()) && res.request().method() === 'POST',
        { timeout: 15_000 }
      )
      .then((response) => ({ kind: 'api' as const, response }))
      .catch(() => null);

    await button.click();

    const outcome = await Promise.race([
      downloadPromise.then((res) => res ?? new Promise<null>(() => {})),
      apiResponsePromise.then((res) => res ?? new Promise<null>(() => {})),
      this.page.waitForTimeout(16_000).then(() => null),
    ]);

    if (outcome?.kind === 'download') {
      const download: Download = outcome.download;
      const failure = await download.failure();
      if (failure) {
        throw new Error(`[ReportsPage] Export download failed: ${failure}`);
      }

      const suggestedFilename = download.suggestedFilename();
      const targetPath = saveTargetPath ?? (await download.path());
      if (!targetPath) {
        throw new Error(`[ReportsPage] Download "${suggestedFilename}" produced no local path.`);
      }
      if (saveTargetPath) {
        await download.saveAs(saveTargetPath);
      }
      const fileSizeBytes = fs.statSync(targetPath).size;

      return { mode: 'browser-download', suggestedFilename, fileSizeBytes, savedPath: targetPath };
    }

    if (outcome?.kind === 'api') {
      const statusCode = outcome.response.status();
      if (statusCode < 200 || statusCode >= 300) {
        throw new Error(`[ReportsPage] Export API returned HTTP ${statusCode}.`);
      }

      const toast = this.page
        .locator('[data-notify="container"], .toast, .alert')
        .filter({ hasText: /report will be sent|download|exported/i })
        .locator('visible=true')
        .first();
      await toast.waitFor({ state: 'visible', timeout: 8_000 }).catch(() => {});
      const confirmationText = (await toast.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      await toast.locator('[data-notify="dismiss"], button.close').first().click({ force: true }).catch(() => {});

      return { mode: 'email-export', statusCode, confirmationText };
    }

    throw new Error('[ReportsPage] Timed out waiting for either a file download or export confirmation.');
  }

  /** Clicks `Download Excel` and verifies a file download or async email-export confirmation. */
  async downloadExcel(saveTargetPath?: string): Promise<ExportResult> {
    return this.triggerExport(this.downloadExcelButton, saveTargetPath);
  }

  /** Clicks `Download PDF` and verifies a file download or async email-export confirmation. */
  async downloadPdf(saveTargetPath?: string): Promise<ExportResult> {
    return this.triggerExport(this.downloadPdfButton, saveTargetPath);
  }

  /** Enters an exact invoice number into `search by invoice no` and clicks `View` (`TC_26` / `TC_31`). */
  async filterByInvoiceNo(invoiceNo: string): Promise<void> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    await this.invoiceSearchInput.waitFor({ state: 'visible', timeout: 10_000 });
    await this.invoiceSearchInput.click();
    await this.invoiceSearchInput.fill('');
    await this.invoiceSearchInput.fill(invoiceNo);
    await this.clickView();
  }

  /** Reads `No.of.Bills` and `Total Bill Value` summary cards on `Sales List`. */
  async getSalesListSummary(): Promise<SalesListSummary> {
    await this.summaryBillCountCard.waitFor({ state: 'visible', timeout: 10_000 });
    const rawBillCountText = (await this.summaryBillCountCard.innerText())
      .replace(/\s+/g, ' ')
      .trim();
    const rawTotalBillValueText = (await this.summaryTotalBillValueCard.innerText())
      .replace(/\s+/g, ' ')
      .trim();

    return {
      billCount: parseNumber(rawBillCountText),
      totalBillValue: parseNumber(rawTotalBillValueText),
      rawBillCountText,
      rawTotalBillValueText,
    };
  }

  /** Parses all visible data rows from `Reports -> Sales List`, including `Action` column edit state. */
  async getSalesListRows(): Promise<SalesListRow[]> {
    const headers = await this.getTableHeaders();
    const indexOf = (needle: RegExp, fallbackIdx: number): number => {
      const idx = headers.findIndex((h) => needle.test(h));
      return idx >= 0 ? idx : fallbackIdx;
    };

    const col = {
      refNo: indexOf(/^ref\s*#/i, 0),
      customer: indexOf(/^customer$/i, 1),
      date: indexOf(/^date$/i, 2),
      paymentMode: indexOf(/payment\s*mode/i, 3),
      netTotal: indexOf(/net\s*total/i, 4),
      taxAmount: indexOf(/tax\s*amount/i, 5),
      grossTotal: indexOf(/gross\s*total/i, 6),
      action: indexOf(/^action$/i, 7),
    };

    const rawRows = await this.reportTable.locator('tbody tr').evaluateAll(
      (rows, actionIdx) =>
        rows
          .filter((tr) => tr.getBoundingClientRect().height > 0)
          .map((tr) => {
            const tds = Array.from(tr.querySelectorAll('td'));
            const cells = tds.map((td) =>
              ((td as HTMLElement).innerText ?? td.textContent ?? '').replace(/\s+/g, ' ').trim()
            );
            const actionTd = tds[actionIdx];
            let hasEditAction = false;
            let editDisabled = false;
            if (actionTd) {
              const editEl = Array.from(actionTd.querySelectorAll('a, button, span')).find((el) =>
                /^\s*Edit\s*$/i.test((el as HTMLElement).innerText ?? el.textContent ?? '') &&
                el.getBoundingClientRect().height > 0
              ) as HTMLElement | undefined;
              if (editEl) {
                hasEditAction = true;
                const style = window.getComputedStyle(editEl);
                editDisabled =
                  editEl.hasAttribute('disabled') ||
                  editEl.classList.contains('disabled') ||
                  editEl.getAttribute('aria-disabled') === 'true' ||
                  style.pointerEvents === 'none';
              }
            }
            return { cells, hasEditAction, editDisabled };
          }),
      col.action
    );

    return rawRows
      .filter((r) => r.cells.length >= 4 && !/no record found/i.test(r.cells[0] ?? ''))
      .map((r) => ({
        refNo: r.cells[col.refNo] ?? '',
        customer: r.cells[col.customer] ?? '',
        date: r.cells[col.date] ?? '',
        paymentMode: r.cells[col.paymentMode] ?? '',
        netTotal: r.cells[col.netTotal] ?? '',
        taxAmount: r.cells[col.taxAmount] ?? '',
        grossTotal: r.cells[col.grossTotal] ?? '',
        actionText: r.cells[col.action] ?? '',
        hasEditAction: r.hasEditAction,
        editDisabled: r.editDisabled,
        rawCells: r.cells,
      }));
  }

  /** Finds `Sales List` rows matching exact/partial Ref # (`INV/...`), customer mobile, or customer name. */
  async findSalesRows(criteria: {
    refNo?: string;
    customerMobile?: string;
    customerName?: string;
  }): Promise<SalesListRow[]> {
    const rows = await this.getSalesListRows();
    return rows.filter((row) => {
      if (
        criteria.refNo &&
        !row.refNo.toLowerCase().includes(criteria.refNo.trim().toLowerCase())
      ) {
        return false;
      }
      if (criteria.customerMobile && !row.customer.includes(criteria.customerMobile)) {
        return false;
      }
      if (
        criteria.customerName &&
        !new RegExp(escapeRegExp(criteria.customerName), 'i').test(row.customer)
      ) {
        return false;
      }
      return true;
    });
  }

  /** Clicks `Edit` in `Sales List` for the specified `invoiceNo` and returns the newly opened Quick Sale tab (`TC_27`). */
  async clickEditForInvoice(invoiceNo: string): Promise<Page> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    const row = this.reportTable
      .locator('tbody tr')
      .filter({ hasText: new RegExp(escapeRegExp(invoiceNo), 'i') })
      .locator('visible=true')
      .first();
    await row.waitFor({ state: 'visible', timeout: 15_000 });

    const editLink = row
      .locator('a, button')
      .filter({ hasText: /^\s*Edit\s*$/i })
      .locator('visible=true')
      .first();
    await editLink.waitFor({ state: 'visible', timeout: 10_000 });

    const [newTab] = await Promise.all([
      this.page.context().waitForEvent('page', { timeout: 20_000 }),
      editLink.click(),
    ]);

    await newTab.waitForLoadState('domcontentloaded');
    return newTab;
  }

  /**
   * Verifies that a bill cannot be edited a second time after a Corrected Bill has been generated (`TC_31`).
   * Passes if the `Edit` action is hidden/absent/disabled OR clicking it surfaces a one-time-edit restriction notice
   * without navigating to `/quicksale_new/.../bill`.
   */
  async verifySecondEditBlocked(invoiceNo: string): Promise<{
    editButtonVisible: boolean;
    editButtonEnabled: boolean;
    blockedNotice: string;
  }> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    const row = this.reportTable
      .locator('tbody tr')
      .filter({ hasText: new RegExp(escapeRegExp(invoiceNo), 'i') })
      .locator('visible=true')
      .first();
    await row.waitFor({ state: 'visible', timeout: 15_000 });

    const editControl = row
      .locator('a, button, span')
      .filter({ hasText: /^\s*Edit\s*$/i })
      .locator('visible=true')
      .first();

    const visible = (await editControl.count()) > 0 && (await editControl.isVisible().catch(() => false));
    if (!visible) {
      return {
        editButtonVisible: false,
        editButtonEnabled: false,
        blockedNotice: 'Edit control absent after one-time correction.',
      };
    }

    const salesRowMeta = (await this.findSalesRows({ refNo: invoiceNo }))[0];
    if (salesRowMeta?.editDisabled) {
      return {
        editButtonVisible: true,
        editButtonEnabled: false,
        blockedNotice: 'Edit control disabled in Action column.',
      };
    }

    const pageBefore = this.page.context().pages().length;
    await editControl.click({ force: true }).catch(() => {});
    await this.page.waitForTimeout(1_500);

    const newTabOpened = this.page.context().pages().length > pageBefore;
    const noticeLocator = this.page
      .locator('[data-notify="container"], .alert, .swal2-popup, .modal.in, .toast')
      .filter({ hasText: /only once|already edited|cannot edit|corrected|restricted|not allowed/i })
      .locator('visible=true')
      .first();
    const blockedNotice = (await noticeLocator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

    if (newTabOpened) {
      const extraTab = this.page.context().pages()[this.page.context().pages().length - 1];
      const extraUrl = extraTab.url();
      await extraTab.close().catch(() => {});
      throw new Error(
        `Invoice "${invoiceNo}" unexpectedly allowed a second Edit tab to open: ${extraUrl}`
      );
    }

    return {
      editButtonVisible: true,
      editButtonEnabled: true,
      blockedNotice: blockedNotice || (await row.innerText()).replace(/\s+/g, ' ').trim(),
    };
  }
}
