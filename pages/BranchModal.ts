import { expect, type Locator, type Page } from '@playwright/test';
import { env as defaultResolvedEnv, type ResolvedEnv } from '../config/env';
import {
  dismissBlockingOverlays as dismissSharedOverlays,
  installOverlayGuards,
} from '../utils/overlayGuards';

export interface BranchCardSummary {
  name: string;
  outletText: string;
  outletId: string;
  locationText: string;
  fullText: string;
}

export interface BranchLandingResult {
  autoOpened: boolean;
  activeOutletId?: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Page Object Model for the `Choose a branch` modal and Appointment Calendar landing (`TS_02`: `TC_03`).
 * Handles both multi-branch accounts (modal auto-opens on `/product/feature/appointment`) and
 * single-branch accounts (active outlet auto-selected; modal openable via user menu -> `change branch`).
 */
export class BranchModal {
  readonly page: Page;
  readonly resolvedEnv: ResolvedEnv;

  readonly modal: Locator;
  readonly heading: Locator;
  readonly searchInput: Locator;
  readonly branchCards: Locator;
  readonly emptyState: Locator;
  readonly userMenuButton: Locator;
  readonly changeBranchTrigger: Locator;
  readonly activeBranchBlock: Locator;
  readonly activeOutletLabel: Locator;
  readonly calendarStaffHeaders: Locator;
  readonly calendarDateInput: Locator;

  constructor(page: Page, resolvedEnv: ResolvedEnv = defaultResolvedEnv) {
    this.page = page;
    this.resolvedEnv = resolvedEnv;

    this.modal = page.locator('#choosebranch');
    this.heading = page
      .locator('#choosebranch .modal-title, #choosebranch h4')
      .filter({ hasText: /choose a branch/i })
      .first();
    this.searchInput = page
      .locator('#choosebranch #search-branch, #choosebranch input[placeholder*="Search by Branch or Location" i]')
      .first();
    this.branchCards = page.locator('#choosebranch ul.choose_br_blk > li');
    this.emptyState = page.locator('#choosebranch .search-help-icon');

    this.userMenuButton = page.locator('#dd-user-menu');
    this.changeBranchTrigger = page
      .locator('a[data-target="#choosebranch"], .mio__cb-label')
      .locator('visible=true')
      .first();
    this.activeBranchBlock = page.locator('.mio__branch-blk:not(.mobl)').first();
    this.activeOutletLabel = page.locator('.mio__outletId-label:not(.mobl)').first();

    this.calendarStaffHeaders = page.locator('th.fc-resource-cell');
    this.calendarDateInput = page.locator('#calendardate');
  }

  /** Registers automatic Playwright locator handlers to dismiss blocking popups/toasts if they appear mid-flow. */
  async ensureOverlayHandlerInstalled(): Promise<void> {
    await installOverlayGuards(this.page);
  }

  /** Explicitly dismisses any blocking `#newFeatureUpdate` dialog or top-right toast if currently visible. */
  async dismissBlockingOverlays(): Promise<void> {
    await dismissSharedOverlays(this.page, { includeSuccessToasts: true });
  }

  /** Returns true when `#choosebranch` is currently visible on the page. */
  async isOpen(): Promise<boolean> {
    return this.modal.isVisible().catch(() => false);
  }

  /**
   * Waits for `/product/feature/appointment` after login and determines whether `#choosebranch`
   * auto-opened (multi-branch) or the single configured outlet was auto-selected by MioSalon.
   */
  async waitForPostLoginLanding(autoOpenTimeoutMs = 3_500): Promise<BranchLandingResult> {
    await this.ensureOverlayHandlerInstalled();
    await this.page.waitForURL(/\/product\/feature\/appointment/i, {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });

    const modalAppeared = await this.modal
      .waitFor({ state: 'visible', timeout: autoOpenTimeoutMs })
      .then(() => true)
      .catch(() => false);

    await this.dismissBlockingOverlays();

    if (modalAppeared) {
      await this.heading.waitFor({ state: 'visible', timeout: 5_000 });
      return { autoOpened: true };
    }

    await this.userMenuButton.waitFor({ state: 'visible', timeout: 15_000 });
    const activeOutletId = await this.getActiveOutletIdFromUserMenu();
    return { autoOpened: false, activeOutletId };
  }

  /** Reads the active Outlet ID from the top-right user menu (`.mio__outletId-label`), closing the menu afterward. */
  async getActiveOutletIdFromUserMenu(): Promise<string> {
    const alreadyVisible = await this.activeOutletLabel.isVisible().catch(() => false);
    if (!alreadyVisible) {
      await this.userMenuButton.waitFor({ state: 'visible', timeout: 15_000 });
      await this.userMenuButton.click();
      await this.activeOutletLabel.waitFor({ state: 'visible', timeout: 5_000 });
    }

    const text = (await this.activeOutletLabel.innerText()).trim();
    const match = text.match(/\b(\d+)\b/);

    if (!alreadyVisible) {
      await this.userMenuButton.click();
      await this.activeOutletLabel.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    }

    return match ? match[1] : text;
  }

  /** Opens `#choosebranch` via `#dd-user-menu` -> `change branch` if it is not already visible. */
  async openViaUserMenu(): Promise<void> {
    await this.dismissBlockingOverlays();
    if (await this.isOpen()) {
      return;
    }

    const triggerVisible = await this.changeBranchTrigger.isVisible().catch(() => false);
    if (!triggerVisible) {
      await this.userMenuButton.waitFor({ state: 'visible', timeout: 15_000 });
      await this.userMenuButton.click();
    }

    await this.changeBranchTrigger.waitFor({ state: 'visible', timeout: 5_000 });
    await this.changeBranchTrigger.click();

    await this.modal.waitFor({ state: 'visible', timeout: 10_000 });
    await this.heading.waitFor({ state: 'visible', timeout: 5_000 });
  }

  /** Ensures `#choosebranch` is open, visible, and populated with its search box and branch cards. */
  async ensureOpen(autoOpenTimeoutMs = 3_500): Promise<BranchLandingResult> {
    await this.dismissBlockingOverlays();
    if (await this.isOpen()) {
      await this.heading.waitFor({ state: 'visible', timeout: 5_000 });
      await this.searchInput.waitFor({ state: 'visible', timeout: 5_000 });
      return { autoOpened: true };
    }

    const landing = await this.waitForPostLoginLanding(autoOpenTimeoutMs);
    if (!landing.autoOpened) {
      await this.openViaUserMenu();
    }

    await this.dismissBlockingOverlays();
    await expect(this.heading).toBeVisible();
    await expect(this.searchInput).toBeVisible();
    await this.branchCards.first().waitFor({ state: 'visible', timeout: 10_000 });
    return landing;
  }

  /** Returns a locator for the branch card whose `Outlet ID` matches the given ID (defaults to `env.outletId`). */
  getCardByOutletId(outletId: string = this.resolvedEnv.outletId): Locator {
    const outletPattern = new RegExp(`Outlet\\s*ID\\s*:\\s*${escapeRegExp(outletId)}(?!\\d)`, 'i');
    return this.branchCards.filter({ hasText: outletPattern }).first();
  }

  /** Returns structured summaries for all currently visible branch cards inside `#choosebranch`. */
  async getVisibleCards(): Promise<BranchCardSummary[]> {
    return this.branchCards.evaluateAll((elements) =>
      elements
        .filter((el) => {
          const style = window.getComputedStyle(el);
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            el.getBoundingClientRect().height > 0
          );
        })
        .map((el) => {
          const name = (el.querySelector('.st_name')?.textContent ?? '').trim();
          const outletText = (el.querySelector('.st_name_outletId-label')?.textContent ?? '').trim();
          const outletMatch = outletText.match(/\b(\d+)\b/);
          const locationEl = el.querySelector('.st_details p:not(.st_name):not(.st_name_outletId-label)');
          const locationText = (locationEl?.textContent ?? '').trim();
          const fullText = (el.textContent ?? '').replace(/\s+/g, ' ').trim();

          return {
            name,
            outletText,
            outletId: outletMatch ? outletMatch[1] : '',
            locationText,
            fullText,
          };
        })
    );
  }

  /** Enters a search keyword into `Search by Branch or Location` and waits for AngularJS filtering to settle. */
  async search(keyword: string): Promise<void> {
    await this.searchInput.waitFor({ state: 'visible', timeout: 5_000 });
    await this.searchInput.click();
    await this.searchInput.fill(keyword);
    await this.searchInput.dispatchEvent('input');
    await this.page.waitForTimeout(200);
  }

  /** Clears the branch search filter so all outlets reappear. */
  async clearSearch(): Promise<void> {
    await this.search('');
    await this.branchCards.first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
  }

  /**
   * Selects the branch card matching `outletId` (QA/Dev: `780655`, Prod: `175640`),
   * waits for the modal to close, and confirms the Appointment Calendar loads.
   */
  async selectBranchByOutletId(outletId: string = this.resolvedEnv.outletId): Promise<string[]> {
    await this.ensureOpen();

    if ((await this.searchInput.inputValue()) !== '') {
      await this.clearSearch();
    }

    const card = this.getCardByOutletId(outletId);
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card.locator('.st_name')).not.toHaveText(/^\s*$/);
    await expect(card).toContainText(new RegExp(`Outlet\\s*ID\\s*:\\s*${escapeRegExp(outletId)}`, 'i'));

    const clickTarget = (await card.locator('a').count()) > 0 ? card.locator('a').first() : card;
    const navigationPromise = this.page
      .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 4_000 })
      .catch(() => null);

    await clickTarget.click();
    await this.modal.waitFor({ state: 'hidden', timeout: 15_000 }).catch(() => {});
    await navigationPromise;
    await this.page.waitForLoadState('domcontentloaded').catch(() => {});
    return this.waitForCalendarLoaded();
  }

  /** Waits for the Appointment Calendar (`#calendardate` and staff columns) to render and returns staff names. */
  async waitForCalendarLoaded(timeoutMs = 20_000): Promise<string[]> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const remaining = Math.max(1_000, deadline - Date.now());
      try {
        await this.page.waitForURL(/\/product\/feature\/appointment/i, {
          waitUntil: 'domcontentloaded',
          timeout: remaining,
        });

        await this.calendarStaffHeaders.first().waitFor({ state: 'visible', timeout: remaining });
        if ((await this.calendarDateInput.count()) > 0) {
          await expect(this.calendarDateInput).toBeVisible({ timeout: 5_000 });
        }

        const rawStaff = await this.calendarStaffHeaders.allInnerTexts();
        const staffNames = rawStaff.map((s) => s.trim()).filter(Boolean);
        if (staffNames.length > 0) {
          return staffNames;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/Execution context was destroyed|Target page, context or browser has been closed|navigation/i.test(msg)) {
          await this.page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {});
          continue;
        }
        throw err;
      }
    }

    throw new Error(`[BranchModal][${this.resolvedEnv.key}] Timed out waiting for Appointment Calendar staff columns.`);
  }

  /** Asserts that zero branch cards match and the empty-state message is cleanly displayed. */
  async verifyEmptyState(): Promise<void> {
    await expect(this.branchCards).toHaveCount(0, { timeout: 5_000 });
    await expect(this.emptyState).toBeVisible({ timeout: 5_000 });
    await expect(this.emptyState).toContainText(/not much left|can't find anything|no.*result/i);
  }
}
