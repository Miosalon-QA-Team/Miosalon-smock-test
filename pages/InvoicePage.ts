import { expect, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import { dismissBlockingOverlays, installOverlayGuards } from '../utils/overlayGuards';

export interface InvoiceLineItem {
  itemName: string;
  staff: string;
  duration: string;
  price: number;
  qty: number;
  discount: string;
  tax: number;
  total: number;
  rawText: string;
}

export interface InvoicePaymentRow {
  paymentMode: string;
  amount: number;
  date: string;
  status: string;
  rawText: string;
}

export interface InvoiceDetails {
  currentUrl: string;
  billNumber: string;
  isCorrectedBill: boolean;
  correctedBadgeColor: string;
  outletHeaderText: string;
  billDateText: string;
  cashierText: string;
  customerName: string;
  customerMobile: string;
  prepaidBalanceText: string;
  items: InvoiceLineItem[];
  totalAmount: number;
  netAmount: number;
  grandTotal: number;
  amountPaid: number;
  outstanding: number;
  paymentRows: InvoicePaymentRow[];
  fullText: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Page Object Model for MioSalon generated Invoice & Corrected Bill (`TS_07`: `/invoice/<id>/pl`
 * and `TS_10`: `/invoice/<corrected_id>/pl`).
 */
export class InvoicePage {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;

  readonly thermalPrintButton: Locator;
  readonly printA4Button: Locator;
  readonly actionsButton: Locator;
  readonly billHeader: Locator;
  readonly correctedBillBadge: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.thermalPrintButton = page
      .locator('button, a')
      .filter({ hasText: /Thermal Print/i })
      .locator('visible=true')
      .first();
    this.printA4Button = page
      .locator('button, a')
      .filter({ hasText: /Print A4/i })
      .locator('visible=true')
      .first();
    this.actionsButton = page
      .locator('button, a')
      .filter({ hasText: /^\s*Actions\s*$/i })
      .locator('visible=true')
      .first();
    this.billHeader = page
      .locator('h1, h2, h3, h4, h5, div, span, strong, b, p')
      .filter({ hasText: /(?:Bill|RECEIPT)\s*#\s*[A-Z0-9\/_-]+/i })
      .locator('visible=true')
      .last();
    this.correctedBillBadge = page
      .locator('span, small, strong, b, div, font, h1, h2, h3, h4, h5, p')
      .filter({ hasText: /\(\s*Corrected\s+(?:Bill|RECEIPT)\s*\)/i })
      .locator('visible=true')
      .last();
  }

  /** Waits for `/product/feature/invoice/.../pl` URL and rendered `Bill #` header + line items. */
  async waitForLoaded(): Promise<void> {
    await installOverlayGuards(this.page);
    await this.page.waitForURL(/\/product\/feature\/invoice\/[^/]+\/pl/i, {
      waitUntil: 'domcontentloaded',
      timeout: 25_000,
    });
    await this.billHeader.waitFor({ state: 'visible', timeout: 20_000 });
    await expect
      .poll(
        async () => {
          const details = await this.readDomDetails();
          return Boolean(details.billNumber && details.items.length > 0 && details.grandTotal > 0);
        },
        { timeout: 15_000, intervals: [300, 500, 800] }
      )
      .toBe(true);

    // Allow brief async hydration for Mode Of Payment row statuses to settle before reading details.
    await expect
      .poll(
        async () => {
          const details = await this.readDomDetails();
          return (
            details.paymentRows.length > 0 &&
            details.paymentRows.every((p) => !/^failed$/i.test(p.status))
          );
        },
        { timeout: 5_000, intervals: [250, 400, 600] }
      )
      .toBe(true)
      .catch(() => { });

    await dismissBlockingOverlays(this.page, { includeSuccessToasts: true });
  }

  private async readDomDetails(): Promise<Omit<InvoiceDetails, 'currentUrl'>> {
    return this.page.evaluate(() => {
      const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
      const parseNum = (s: string): number => {
        const m = s.replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)/);
        return m ? Number(m[1]) : 0;
      };

      const fullText = clean(document.body.innerText);

      const billMatch = fullText.match(/(?:Bill|RECEIPT)\s*#\s*([A-Z0-9\/_-]+)/i);
      const billNumber = billMatch ? billMatch[1].trim() : '';

      const correctedRegex = /\(\s*Corrected\s+(?:Bill|RECEIPT)\s*\)/i;
      let isCorrectedBill = correctedRegex.test(fullText);
      let correctedBadgeColor = '';
      const badgeEl = Array.from(
        document.querySelectorAll('span, small, strong, b, div, font, h1, h2, h3, h4, h5, p')
      ).find(
        (el) =>
          correctedRegex.test(el.textContent ?? '') &&
          el.getBoundingClientRect().height > 0 &&
          el.children.length === 0
      );
      if (badgeEl) {
        isCorrectedBill = true;
        correctedBadgeColor = window.getComputedStyle(badgeEl).color;
      }

      const billDateMatch = fullText.match(/(?:Bill|RECEIPT)\s*DATE\s*:?\s*(.+?)(?=\s+Cashier\s*:|$)/i);
      const cashierMatch = fullText.match(/Cashier\s*:?\s*(.+?)(?=\s+Name\s*:|\s+Mobile\s*No\s*:|$)/i);
      const customerNameMatch = fullText.match(/(?:^|\s)Name\s*:?\s*([A-Za-z0-9 ._'-]+?)(?=\s+Mobile|\s+Prepaid|$)/i);
      const customerMobileMatch = fullText.match(/Mobile\s*No\s*:?\s*(\+?\d[\d\s-]{8,15})/i);
      const prepaidMatch = fullText.match(/Prepaid\s*Balance[^:]*:\s*(₹\s*[\d,]+(?:\.\d+)?)/i);

      // Parse Item table and Mode Of Payment table separately by inspecting column headers.
      const items: InvoiceLineItem[] = [];
      const paymentRows: InvoicePaymentRow[] = [];

      const tables = Array.from(document.querySelectorAll('table')).filter(
        (tbl) => tbl.getBoundingClientRect().height > 0
      );

      for (const tbl of tables) {
        const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th')).map((th) =>
          clean(th.textContent).toLowerCase()
        );
        const rows = Array.from(tbl.querySelectorAll('tbody tr')).filter(
          (tr) => tr.getBoundingClientRect().height > 0
        );

        const colIdx = (needle: RegExp, fallback: number): number => {
          const idx = headers.findIndex((h) => needle.test(h));
          return idx >= 0 ? idx : fallback;
        };

        const readVisibleCells = (tr: Element): string[] =>
          Array.from(tr.querySelectorAll('td'))
            .filter((td) => {
              const rect = td.getBoundingClientRect();
              const style = window.getComputedStyle(td);
              return (
                rect.height > 0 &&
                rect.width > 0 &&
                style.display !== 'none' &&
                style.visibility !== 'hidden'
              );
            })
            .map((td) => clean((td as HTMLElement).innerText || td.textContent));

        if (headers.some((h) => h.includes('item')) && headers.some((h) => h.includes('staff'))) {
          for (const tr of rows) {
            const cells = readVisibleCells(tr);
            if (cells.length < 4) continue;
            items.push({
              itemName: cells[colIdx(/item/, 0)] ?? '',
              staff: cells[colIdx(/staff/, 1)] ?? '',
              duration: cells[colIdx(/duration/, 2)] ?? '',
              price: parseNum(cells[colIdx(/price/, 3)] ?? '0'),
              qty: parseNum(cells[colIdx(/qty/, 4)] ?? '1') || 1,
              discount: cells[colIdx(/discount/, 5)] ?? '0',
              tax: parseNum(cells[colIdx(/tax/, 6)] ?? '0'),
              total: parseNum(cells[colIdx(/total/, cells.length - 1)] ?? '0'),
              rawText: clean((tr as HTMLElement).innerText || tr.textContent),
            });
          }
        } else if (
          headers.some((h) => h.includes('payment mode')) &&
          headers.some((h) => h.includes('status'))
        ) {
          for (const tr of rows) {
            const cells = readVisibleCells(tr);
            if (cells.length < 3) continue;
            paymentRows.push({
              paymentMode: cells[colIdx(/payment mode/, 0)] ?? '',
              amount: parseNum(cells[colIdx(/amount/, 1)] ?? '0'),
              date: cells[colIdx(/date/, 2)] ?? '',
              status: cells[colIdx(/status/, 3)] ?? '',
              rawText: clean((tr as HTMLElement).innerText || tr.textContent),
            });
          }
        }
      }

      const matchAmount = (labelRegex: RegExp): number => {
        const m = fullText.match(labelRegex);
        return m ? parseNum(m[1]) : 0;
      };

      const totalAmount = matchAmount(/\bTotal\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const netAmount = matchAmount(/Net\s*Amount\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const grandTotal = matchAmount(/Grand\s*Total\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const amountPaid = matchAmount(/Amount\s*Paid\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);
      const outstanding = matchAmount(/Outstanding\s*:\s*[^\d-]*([\d,]+(?:\.\d+)?)/i);

      const outletBlockMatch = fullText.match(/Actions\s+([\s\S]*?)\s+(?:Bill|RECEIPT)\s*#/i);
      const outletHeaderText = outletBlockMatch ? clean(outletBlockMatch[1]) : '';

      return {
        billNumber,
        isCorrectedBill,
        correctedBadgeColor,
        outletHeaderText,
        billDateText: billDateMatch ? clean(billDateMatch[1]) : '',
        cashierText: cashierMatch ? clean(cashierMatch[1]) : '',
        customerName: customerNameMatch ? clean(customerNameMatch[1]) : '',
        customerMobile: customerMobileMatch ? clean(customerMobileMatch[1]) : '',
        prepaidBalanceText: prepaidMatch ? clean(prepaidMatch[1]) : '',
        items,
        totalAmount,
        netAmount,
        grandTotal,
        amountPaid,
        outstanding,
        paymentRows,
        fullText,
      };
    });
  }

  /** Reads full structured details from the loaded Invoice page. */
  async getDetails(): Promise<InvoiceDetails> {
    const domDetails = await this.readDomDetails();
    return {
      currentUrl: this.page.url(),
      ...domDetails,
    };
  }

  /** Convenience assertion verifying Invoice customer, mobile, and service line items (`TC_23` / `TC_30`). */
  static assertMatchesBooking(
    details: InvoiceDetails,
    expected: {
      customerName: string;
      customerMobile: string;
      services: Array<{ name: string; staff: string }>;
    }
  ): void {
    expect(details.currentUrl).toMatch(/\/product\/feature\/invoice\/[^/]+\/pl/i);
    expect(details.billNumber).toMatch(/[A-Z0-9\/_-]+/i);

    const firstToken = expected.customerName.trim().split(/\s+/)[0];
    expect(details.customerName || details.fullText).toMatch(new RegExp(escapeRegExp(firstToken), 'i'));
    expect(details.customerMobile || details.fullText).toContain(expected.customerMobile);

    for (const svc of expected.services) {
      const matched = details.items.find((item) =>
        item.itemName.toLowerCase().includes(svc.name.toLowerCase())
      );
      expect(
        matched,
        `Missing service "${svc.name}" on Invoice ${details.billNumber}. Items: ${JSON.stringify(details.items)}`
      ).toBeDefined();

      const staffFirst = svc.staff.trim().split(/\s+/)[0];
      expect(matched!.staff.toLowerCase()).toContain(staffFirst.toLowerCase());
      expect(matched!.total).toBeGreaterThan(0);
    }

    expect(details.grandTotal).toBeGreaterThan(0);
  }
}
