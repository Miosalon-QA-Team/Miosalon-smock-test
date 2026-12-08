import { expect, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import { dismissBlockingOverlays, installOverlayGuards } from '../utils/overlayGuards';

export interface QuickSaleLineItem {
  serviceName: string;
  staffName: string;
  qty: number;
  price: number;
  discount: string;
  total: number;
  serviceLocked: boolean;
  rawText: string;
}

export interface QuickSaleDetails {
  currentUrl: string;
  isEditMode: boolean;
  customerText: string;
  customerMobile: string;
  lineItems: QuickSaleLineItem[];
  subTotal: number;
  taxAmount: number;
  grandTotal: number;
  payableAmount: number;
  cashAmount: number;
  warningText: string;
  previousPaymentsNoteText: string;
  fullText: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseCurrency(text: string): number {
  const cleaned = text.replace(/,/g, '');
  const match = cleaned.match(/(-?\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : 0;
}

/**
 * Page Object Model for MioSalon Quick Sale (`TS_06`: Raise Sale Billing `/quicksale_new/<id>/ap`
 * and `TS_09`: Edit Invoice `/quicksale_new/<id>/bill`).
 */
export class QuickSalePage {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;

  readonly pageHeading: Locator;
  readonly switchToOldButton: Locator;
  readonly warningBanner: Locator;
  readonly previousPaymentsNote: Locator;
  readonly customerMobileInput: Locator;
  readonly addServiceButton: Locator;
  readonly addProductButton: Locator;
  readonly checkoutButton: Locator;
  readonly resetButton: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.pageHeading = page
      .locator('h1, h2, h3, h4, .page-title, .mio-title')
      .filter({ hasText: /^\s*Quick Sale\s*$/i })
      .locator('visible=true')
      .first();
    this.switchToOldButton = page
      .locator('button, a')
      .filter({ hasText: /Switch to old quick sale/i })
      .locator('visible=true')
      .first();
    this.warningBanner = page
      .locator('.alert, [role="alert"], .bg-warning, .mio-warning, div')
      .filter({
        hasText:
          /Any changes to invoice details will affect reports|Invoice is allowed to edit only once/i,
      })
      .locator('visible=true')
      .last();
    this.previousPaymentsNote = page
      .locator('.alert, .bg-info, div, p')
      .filter({ hasText: /Previous payments will remain unchanged/i })
      .locator('visible=true')
      .last();
    this.customerMobileInput = page
      .locator(
        'input[placeholder*="mobile" i], input[ng-model*="mobile" i], input[ng-model*="customer" i]'
      )
      .locator('visible=true')
      .first();
    this.addServiceButton = page
      .locator('button, a')
      .filter({ hasText: /^\s*Service\s*$/i })
      .locator('visible=true')
      .first();
    this.addProductButton = page
      .locator('button, a')
      .filter({ hasText: /^\s*Product\s*$/i })
      .locator('visible=true')
      .first();
    this.checkoutButton = page
      .locator('button')
      .filter({ hasText: /^\s*Checkout\s*$/i })
      .locator('visible=true')
      .first();
    this.resetButton = page
      .locator('button')
      .filter({ hasText: /^\s*Reset\s*$/i })
      .locator('visible=true')
      .first();
  }

  /**
   * Waits for Quick Sale URL and Angular async hydration of pre-filled customer & line items.
   * On `/quicksale_new/.../ap`, line items and totals populate ~1–2s after initial route render.
   */
  async waitForLoaded(options: { mode?: 'ap' | 'bill'; expectedMinRows?: number } = {}): Promise<void> {
    await installOverlayGuards(this.page);

    const urlRegex =
      options.mode === 'bill'
        ? /\/product\/feature\/quicksale_new\/[^/]+\/bill/i
        : /\/product\/feature\/quicksale_new\//i;
    await this.page.waitForURL(urlRegex, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await this.checkoutButton.waitFor({ state: 'visible', timeout: 20_000 });
    await expect(this.checkoutButton).toBeInViewport({ timeout: 5_000 });
    if (await this.resetButton.isVisible().catch(() => false)) {
      await expect(this.resetButton).toBeInViewport({ timeout: 5_000 });
    }

    if (options.mode === 'bill') {
      await this.warningBanner.waitFor({ state: 'visible', timeout: 15_000 });
    }

    const minRows = options.expectedMinRows ?? 1;
    await expect
      .poll(
        async () => {
          const snapshot = await this.readDomSnapshot();
          const hasRows = snapshot.lineItems.length >= minRows;
          const hasGrandTotal = snapshot.grandTotal > 0;
          return hasRows && hasGrandTotal;
        },
        { timeout: 20_000, intervals: [300, 500, 800] }
      )
      .toBe(true);

    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
  }

  private async readDomSnapshot(): Promise<Omit<QuickSaleDetails, 'currentUrl' | 'isEditMode'>> {
    return this.page.evaluate(() => {
      const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
      const parseNum = (s: string): number => {
        const m = s.replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)/);
        return m ? Number(m[1]) : 0;
      };

      const fullText = clean(document.body.innerText);

      // Extract line items from both flexbox/div Quick Sale rows and table-based legacy Quick Sale rows.
      const lineItems: Array<{
        serviceName: string;
        staffName: string;
        qty: number;
        price: number;
        discount: string;
        total: number;
        serviceLocked: boolean;
        rawText: string;
      }> = [];

      const isElDisabled = (el: Element | null): boolean => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        return (
          el.hasAttribute('disabled') ||
          el.hasAttribute('readonly') ||
          el.getAttribute('aria-disabled') === 'true' ||
          el.classList.contains('disabled') ||
          style.pointerEvents === 'none' ||
          style.cursor === 'not-allowed' ||
          Boolean(
            el.querySelector(
              '[disabled], [readonly], [aria-disabled="true"], .disabled, button.disabled'
            )
          )
        );
      };

      const readSelectControl = (
        select: HTMLSelectElement
      ): { value: string; disabled: boolean } => {
        const bsWrap = select.closest('.bootstrap-select');
        const btnEl = bsWrap?.querySelector('button.dropdown-toggle') ?? null;
        const btnText = clean(
          btnEl?.querySelector('.filter-option')?.textContent ?? btnEl?.textContent
        );
        const optText = clean(select.selectedOptions?.[0]?.textContent ?? select.value);
        const value =
          optText && !/^\s*select\b/i.test(optText)
            ? optText
            : btnText && !/^\s*select\b/i.test(btnText)
              ? btnText
              : optText || btnText;
        const disabled =
          select.disabled ||
          isElDisabled(select) ||
          isElDisabled(btnEl) ||
          isElDisabled(bsWrap);
        return { value, disabled };
      };

      // Strategy A: Div/Flex rows holding Service <select> + Staff <select>.
      const allSelects = Array.from(document.querySelectorAll('select'));
      const seenRowNodes = new Set<Element>();

      for (const sel of allSelects) {
        if (sel.closest('table')) continue;
        const visibleHost = sel.closest('.bootstrap-select') ?? sel;
        if (visibleHost.getBoundingClientRect().height === 0) continue;

        const optionText = clean(sel.textContent).toLowerCase();
        const isServiceSelect =
          optionText.includes('select service') ||
          /service/i.test(sel.getAttribute('name') ?? sel.id ?? '');
        if (!isServiceSelect) continue;

        let rowContainer: Element | null = sel.parentElement;
        while (rowContainer && rowContainer.parentElement) {
          const selectsInside = rowContainer.querySelectorAll('select').length;
          if (selectsInside >= 2) {
            // Ascend one more level only if the next parent still frames this single item row (<= 2 selects).
            const parentSelects = rowContainer.parentElement.querySelectorAll('select').length;
            if (parentSelects <= 2) {
              rowContainer = rowContainer.parentElement;
            }
            break;
          }
          rowContainer = rowContainer.parentElement;
        }

        if (!rowContainer || seenRowNodes.has(rowContainer)) continue;
        seenRowNodes.add(rowContainer);

        const rowSelects = Array.from(rowContainer.querySelectorAll('select'));
        if (rowSelects.length < 2) continue;

        const serviceInfo = readSelectControl(rowSelects[0]);
        if (!serviceInfo.value || /^select\s*service$/i.test(serviceInfo.value)) {
          continue;
        }
        const staffInfo = readSelectControl(rowSelects[1]);

        const rowInputs = Array.from(rowContainer.querySelectorAll('input')).filter(
          (inp) =>
            inp.getBoundingClientRect().height > 0 &&
            !inp.closest('.dropdown-menu') &&
            inp.type !== 'checkbox' &&
            inp.type !== 'radio' &&
            inp.type !== 'hidden'
        );

        const qty = rowInputs[0] ? parseNum(rowInputs[0].value) || 1 : 1;
        const price = rowInputs[1] ? parseNum(rowInputs[1].value) : 0;
        const discount = rowInputs[2] ? clean(rowInputs[2].value) || '0' : '0';

        const rowInner = clean((rowContainer as HTMLElement).innerText ?? rowContainer.textContent);
        const totalMatches = Array.from(rowInner.matchAll(/₹\s*([\d,]+(?:\.\d+)?)/g));
        const total =
          totalMatches.length > 0 ? parseNum(totalMatches[totalMatches.length - 1][1]) : price;

        lineItems.push({
          serviceName: serviceInfo.value,
          staffName: staffInfo.value,
          qty,
          price,
          discount,
          total,
          serviceLocked: serviceInfo.disabled,
          rawText: rowInner,
        });
      }

      // Strategy B: Fallback for legacy table-based Quick Sale layout.
      if (lineItems.length === 0) {
        const tables = Array.from(document.querySelectorAll('table')).filter(
          (tbl) => tbl.getBoundingClientRect().height > 0
        );

        for (const tbl of tables) {
          const headerTexts = Array.from(tbl.querySelectorAll('thead th')).map((th) =>
            clean(th.textContent).toLowerCase()
          );
          const hasBillingCols =
            headerTexts.some((h) => h.includes('service') || h.includes('item')) &&
            headerTexts.some((h) => h.includes('total'));
          if (!hasBillingCols) continue;

          const rows = Array.from(tbl.querySelectorAll('tbody tr')).filter(
            (tr) => tr.getBoundingClientRect().height > 0
          );

          for (const tr of rows) {
            const cells = Array.from(tr.querySelectorAll('td'));
            if (cells.length < 4) continue;

            const readCellValue = (td: Element | undefined): { value: string; disabled: boolean } => {
              if (!td) return { value: '', disabled: false };
              const select = td.querySelector('select') as HTMLSelectElement | null;
              if (select) return readSelectControl(select);
              const input = td.querySelector('input:not([type="hidden"])') as HTMLInputElement | null;
              if (input) {
                return {
                  value: clean(input.value || input.getAttribute('value') || td.textContent),
                  disabled: input.disabled || input.readOnly || isElDisabled(input) || isElDisabled(td),
                };
              }
              return {
                value: clean((td as HTMLElement).innerText || td.textContent),
                disabled: isElDisabled(td) || !td.querySelector('button, select, input, a'),
              };
            };

            const colIdx = (needle: RegExp, fallback: number): number => {
              const found = headerTexts.findIndex((h) => needle.test(h));
              return found >= 0 ? found : fallback;
            };

            const serviceCell = readCellValue(cells[colIdx(/service|item/, 0)]);
            const staffCell = readCellValue(cells[colIdx(/staff/, 1)]);
            const qtyCell = readCellValue(cells[colIdx(/qty|quantity/, 2)]);
            const priceCell = readCellValue(cells[colIdx(/price/, 3)]);
            const discCell = readCellValue(cells[colIdx(/disc/, 4)]);
            const totalCell = readCellValue(cells[colIdx(/total/, 5)]);

            const rawText = clean((tr as HTMLElement).innerText || tr.textContent);
            if (!serviceCell.value || /select service/i.test(serviceCell.value)) continue;

            lineItems.push({
              serviceName: serviceCell.value,
              staffName: staffCell.value,
              qty: parseNum(qtyCell.value) || 1,
              price: parseNum(priceCell.value),
              discount: discCell.value || '0',
              total: parseNum(totalCell.value),
              serviceLocked: serviceCell.disabled,
              rawText,
            });
          }
        }
      }

      // Extract Billing Summary totals using label proximity.
      const subTotalMatch = fullText.match(/Sub\s*Total\s*:?\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const grandTotalMatch = fullText.match(/Grand\s*Total\s*:?\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const payableMatch = fullText.match(/Payable\s*Amount\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);

      // Estimate tax between Sub Total and Grand Total or explicit Tax line.
      const subTotal = subTotalMatch ? parseNum(subTotalMatch[1]) : 0;
      const grandTotal = grandTotalMatch ? parseNum(grandTotalMatch[1]) : 0;
      const taxMatch = fullText.match(/(?:^|\s)(?:Tax|B|GST)\s*(?:\([^)]+\))?\s*:?\s*₹\s*([\d,]+(?:\.\d+)?)/i);
      const taxAmount =
        grandTotal >= subTotal && subTotal > 0
          ? Number((grandTotal - subTotal).toFixed(2))
          : taxMatch
            ? parseNum(taxMatch[1])
            : 0;

      // Read Cash input inside payment section (input labeled "Cash").
      let cashAmount = 0;
      const visibleInputs = Array.from(document.querySelectorAll('input')).filter(
        (inp) =>
          inp.getBoundingClientRect().height > 0 &&
          inp.type !== 'checkbox' &&
          inp.type !== 'radio' &&
          inp.type !== 'hidden'
      );
      for (const inp of visibleInputs) {
        const ownBox = inp.closest('li, div, label') as HTMLElement | null;
        const ownLabel = clean(ownBox?.innerText ?? ownBox?.textContent ?? '');
        if (/^cash$/i.test(ownLabel) || (/\bcash\b/i.test(ownLabel) && !/\bcard\b|\bprepaid\b|\bpayable/i.test(ownLabel))) {
          cashAmount = parseNum(inp.value);
          break;
        }
      }
      if (cashAmount === 0) {
        for (const inp of visibleInputs) {
          const placeholder = (inp.getAttribute('placeholder') ?? '').toLowerCase();
          const ngModel = (inp.getAttribute('ng-model') ?? '').toLowerCase();
          const labelText = clean(inp.parentElement?.innerText ?? '');
          if (
            placeholder.includes('cash') ||
            ngModel.includes('cash') ||
            /^cash\b/i.test(labelText)
          ) {
            cashAmount = parseNum(inp.value);
            break;
          }
        }
      }

      // Extract customer phone and summary block.
      let customerMobile = '';
      for (const inp of visibleInputs) {
        const val = clean(inp.value);
        if (/^\d{10}$/.test(val)) {
          customerMobile = val;
          break;
        }
      }
      if (!customerMobile) {
        const phoneMatch = fullText.match(/\+?\d{1,3}[\s-]*(\d{10})\b/);
        customerMobile = phoneMatch ? phoneMatch[1] : '';
      }

      const customerSectionMatch = fullText.match(/Customer\*?([\s\S]*?)(?:Service\*|Add items)/i);
      const customerText = customerSectionMatch ? clean(customerSectionMatch[1]) : fullText;

      const warningMatch = fullText.match(
        /Any changes to invoice details will affect reports[\s\S]*?previous month alone\./i
      );
      const prevPaymentsMatch = fullText.match(
        /Previous payments will remain unchanged\.[\s\S]*?today['’]?s date/i
      );

      return {
        customerText,
        customerMobile,
        lineItems,
        subTotal,
        taxAmount,
        grandTotal,
        payableAmount: payableMatch ? parseNum(payableMatch[1]) : 0,
        cashAmount,
        warningText: warningMatch ? clean(warningMatch[0]) : '',
        previousPaymentsNoteText: prevPaymentsMatch ? clean(prevPaymentsMatch[0]) : '',
        fullText,
      };
    });
  }

  /** Reads full Quick Sale summary, customer block, line items, payment fields, and Edit Invoice alerts. */
  async getDetails(): Promise<QuickSaleDetails> {
    const snapshot = await this.readDomSnapshot();
    const currentUrl = this.page.url();
    return {
      currentUrl,
      isEditMode: /\/quicksale_new\/[^/]+\/bill\b/i.test(currentUrl),
      ...snapshot,
    };
  }

  /** Locates the `Cash` payment input field inside the Billing Summary / Payable Amount panel. */
  async getCashInputLocator(): Promise<Locator> {
    const paymentPanel = this.page
      .locator('div, section')
      .filter({ hasText: /Payable Amount/i })
      .filter({ has: this.page.locator('input:not([type="checkbox"])') })
      .locator('visible=true')
      .last();

    const byLabelBlock = paymentPanel
      .locator('li, div, label')
      .filter({ hasText: /\bCash\b/i })
      .filter({ hasNotText: /\bCard\b|\bPrepaid\b|\bPayable Amount\b/i })
      .locator('input[type="text"], input[type="number"], input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])')
      .locator('visible=true')
      .first();

    if ((await byLabelBlock.count()) > 0) {
      return byLabelBlock;
    }

    return this.page
      .locator(
        'input[ng-model*="cash" i], input[placeholder*="cash" i], input[id*="cash" i], input[name*="cash" i]'
      )
      .locator('visible=true')
      .first();
  }

  /** Returns the current numeric `Payable Amount` displayed in Billing Summary. */
  async getPayableAmount(): Promise<number> {
    const details = await this.readDomSnapshot();
    return details.payableAmount;
  }

  /** Returns the current numeric value inside the `Cash` payment field. */
  async getCashAmount(): Promise<number> {
    const cashInput = await this.getCashInputLocator();
    if ((await cashInput.count()) > 0) {
      const val = await cashInput.inputValue().catch(() => '');
      if (val.trim()) {
        return parseCurrency(val);
      }
    }
    const details = await this.readDomSnapshot();
    return details.cashAmount;
  }

  /** Zeroes any non-Cash payment mode fields (such as Card/Prepaid/Online/G-Pay) inside Payable Amount. */
  private async clearNonCashPaymentInputs(): Promise<void> {
    const paymentPanel = this.page
      .locator('div, section')
      .filter({ hasText: /Payable Amount/i })
      .filter({ has: this.page.locator('input:not([type="checkbox"])') })
      .locator('visible=true')
      .last();

    const otherInputs = paymentPanel
      .locator('li, div, label')
      .filter({ hasNotText: /\bCash\b/i })
      .filter({ hasText: /\b(?:Card|Prepaid|Online|G-Pay|UPI)\b/i })
      .locator('input[type="text"], input[type="number"], input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])')
      .locator('visible=true');

    const count = await otherInputs.count().catch(() => 0);
    for (let i = 0; i < count; i++) {
      const inp = otherInputs.nth(i);
      const val = parseCurrency(await inp.inputValue().catch(() => '0'));
      if (val > 0) {
        await inp.fill('0');
        await inp.dispatchEvent('input');
        await inp.dispatchEvent('change');
        await inp.evaluate((el) => (el as HTMLElement).blur()).catch(() => {});
      }
    }
  }

  /**
   * Updates the `Cash` payment field (ensuring its checkbox is enabled if present)
   * and returns updated `{ cashAmount, payableAmount }`.
   */
  async setCashAmount(
    amount: number,
    options: { clearOtherModes?: boolean } = {}
  ): Promise<{ cashAmount: number; payableAmount: number }> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });

    if (options.clearOtherModes) {
      await this.clearNonCashPaymentInputs();
    }

    const cashLabelBlock = this.page
      .locator('li, div, label')
      .filter({ hasText: /\bCash\b/i })
      .filter({ hasNotText: /\bCard\b|\bPrepaid\b|\bPayable Amount\b/i })
      .locator('visible=true')
      .last();
    const cashCheckbox = cashLabelBlock.locator('input[type="checkbox"]').first();
    if ((await cashCheckbox.count()) > 0) {
      const checked = await cashCheckbox.isChecked().catch(() => true);
      if (!checked) {
        await cashCheckbox.check({ force: true });
        await this.page.waitForTimeout(200);
      }
    }

    const cashInput = await this.getCashInputLocator();
    await cashInput.waitFor({ state: 'visible', timeout: 10_000 });
    await cashInput.click();
    await cashInput.fill('');
    await cashInput.fill(String(amount));
    await cashInput.dispatchEvent('input');
    await cashInput.dispatchEvent('change');
    // Blur without pressing Tab so focus never shifts into sibling Card/Online inputs (which auto-fill remaining balance).
    await cashInput.evaluate((el) => (el as HTMLElement).blur());
    await this.page.waitForTimeout(450);

    const updated = await this.readDomSnapshot();
    return {
      cashAmount: parseCurrency(await cashInput.inputValue()),
      payableAmount: updated.payableAmount,
    };
  }

  /** Checks whether all existing billed service rows in Edit Invoice (`/bill`) are locked from item replacement. */
  async verifyExistingServicesLocked(): Promise<boolean> {
    const details = await this.readDomSnapshot();
    if (details.lineItems.length === 0) {
      return false;
    }
    return details.lineItems.every((row) => row.serviceLocked);
  }

  /** Clicks `Checkout`, waits for completion, and returns the generated `/product/feature/invoice/.../pl` URL. */
  async checkout(): Promise<string> {
    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
    await this.checkoutButton.waitFor({ state: 'visible', timeout: 15_000 });
    await expect(this.checkoutButton).toBeEnabled({ timeout: 10_000 });

    await this.checkoutButton.click();
    await this.page.waitForURL(/\/product\/feature\/invoice\/[^/]+\/pl/i, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });
    return this.page.url();
  }

  /** Convenience helper verifying a Quick Sale screen contains expected customer, services, and staff. */
  static assertMatchesAppointment(
    details: QuickSaleDetails,
    expected: {
      customerName: string;
      customerMobile: string;
      services: Array<{ name: string; staff: string }>;
    }
  ): void {
    expect(details.currentUrl).toMatch(/\/product\/feature\/quicksale_new\//i);

    const customerMobileMatch =
      details.customerMobile.includes(expected.customerMobile) ||
      details.fullText.includes(expected.customerMobile);
    expect(
      customerMobileMatch,
      `Expected customer mobile "${expected.customerMobile}" on Quick Sale`
    ).toBe(true);

    const firstToken = expected.customerName.trim().split(/\s+/)[0];
    expect(details.fullText).toMatch(new RegExp(escapeRegExp(firstToken), 'i'));

    for (const svc of expected.services) {
      const matchedItem = details.lineItems.find((item) =>
        item.serviceName.toLowerCase().includes(svc.name.toLowerCase())
      );
      expect(
        matchedItem,
        `Missing service "${svc.name}" in Quick Sale rows: ${JSON.stringify(details.lineItems)}`
      ).toBeDefined();

      const staffFirst = svc.staff.trim().split(/\s+/)[0];
      expect(matchedItem!.staffName.toLowerCase()).toContain(staffFirst.toLowerCase());
      expect(matchedItem!.price).toBeGreaterThan(0);
      expect(matchedItem!.total).toBeGreaterThanOrEqual(matchedItem!.price);
    }

    expect(details.subTotal).toBeGreaterThan(0);
    expect(details.grandTotal).toBeGreaterThanOrEqual(details.subTotal);
  }
}
