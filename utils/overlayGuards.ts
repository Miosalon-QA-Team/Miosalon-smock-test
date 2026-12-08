import type { BrowserContext, Page } from '@playwright/test';

const registeredOverlayPages = new WeakSet<Page>();
const registeredOverlayContexts = new WeakSet<BrowserContext>();

const BLOCKED_POPUP_SELECTOR = '#newFeatureUpdate';

/**
 * Installs context-wide popup suppression before any page script executes (`context.addInitScript`)
 * so intrusive announcement/feature-update popups (`#newFeatureUpdate`) and floating chat
 * overlays NEVER render or block interactions on any page or newly opened tab.
 */
export async function installContextPopupSuppression(context: BrowserContext): Promise<void> {
  if (registeredOverlayContexts.has(context)) {
    return;
  }
  registeredOverlayContexts.add(context);

  await context.addInitScript(() => {
    const STYLE_ID = 'mio-smoke-popup-guard';
    const POPUP_SELECTOR = '#newFeatureUpdate';

    const injectGuardStyle = () => {
      if (document.getElementById(STYLE_ID)) return;
      const root = document.head || document.documentElement;
      if (!root) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = `
        #newFeatureUpdate,
        #newFeatureUpdate.modal,
        #newFeatureUpdate.in,
        #newFeatureUpdate.show,
        .intercom-lightweight-app,
        #intercom-container,
        #fc_frame,
        .freshchat-widget {
          display: none !important;
          visibility: hidden !important;
          opacity: 0 !important;
          pointer-events: none !important;
          z-index: -1 !important;
        }
      `;
      root.appendChild(style);
    };

    let cleaning = false;
    const cleanupSuppressedPopups = () => {
      if (cleaning) return;
      cleaning = true;
      try {
        const el = document.getElementById('newFeatureUpdate');
        if (!el) return;

        const isShown =
          el.classList.contains('in') ||
          el.classList.contains('show') ||
          el.style.display === 'block';
        if (isShown) {
          el.classList.remove('in', 'show');
          el.style.setProperty('display', 'none', 'important');
          el.setAttribute('aria-hidden', 'true');

          const otherOpenModals = Array.from(
            document.querySelectorAll<HTMLElement>('.modal.in, .modal.show')
          ).filter((m) => m.id !== 'newFeatureUpdate' && m.style.display !== 'none');

          if (otherOpenModals.length === 0) {
            document.body?.classList.remove('modal-open');
            if (document.body && document.body.style.paddingRight) {
              document.body.style.paddingRight = '';
            }
            document.querySelectorAll('.modal-backdrop').forEach((bd) => bd.remove());
          }
        }
      } finally {
        cleaning = false;
      }
    };

    const hookBootstrapModal = () => {
      const jq = (
        window as unknown as {
          jQuery?: (arg: unknown) => { on: (ev: string, sel: string, fn: (e: Event) => void) => void };
        }
      ).jQuery;
      if (jq && !(window as unknown as { __mioPopupHooked?: boolean }).__mioPopupHooked) {
        (window as unknown as { __mioPopupHooked?: boolean }).__mioPopupHooked = true;
        try {
          jq(document).on('show.bs.modal', POPUP_SELECTOR, (e: Event) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            cleanupSuppressedPopups();
          });
        } catch {
          // Ignore if jQuery version does not support delegated Bootstrap modal events.
        }
      }
    };

    injectGuardStyle();
    document.addEventListener('DOMContentLoaded', () => {
      injectGuardStyle();
      hookBootstrapModal();
      cleanupSuppressedPopups();
    });
    window.addEventListener('load', () => {
      injectGuardStyle();
      hookBootstrapModal();
      cleanupSuppressedPopups();
    });

    const observer = new MutationObserver(() => {
      if (cleaning) return;
      injectGuardStyle();
      hookBootstrapModal();
      cleanupSuppressedPopups();
    });

    const startObserver = () => {
      if (document.documentElement) {
        observer.observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class'],
        });
      }
    };

    if (document.documentElement) {
      startObserver();
    } else {
      document.addEventListener('readystatechange', startObserver, { once: true });
    }
  });

  context.on('page', (newPage) => {
    void installOverlayGuards(newPage).catch(() => {});
  });

  for (const existingPage of context.pages()) {
    await installOverlayGuards(existingPage).catch(() => {});
  }
}

async function dismissFeatureUpdateModal(page: Page): Promise<void> {
  const modal = page.locator(BLOCKED_POPUP_SELECTOR).first();
  if (!(await modal.isVisible().catch(() => false))) {
    return;
  }

  for (const selector of [
    'button:has-text("Skip")',
    'button:has-text("Remind me Later")',
    'button.modal-close',
    'button.close',
    'button[aria-label="Close"]',
  ]) {
    const btn = modal.locator(selector).locator('visible=true').first();
    if ((await btn.count()) > 0) {
      await btn.click({ force: true }).catch(() => {});
      await page.waitForTimeout(300);
      if (!(await modal.isVisible().catch(() => false))) {
        break;
      }
    }
  }

  await modal.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
}

/**
 * Registers automatic Playwright locator handlers to dismiss blocking `#newFeatureUpdate` popups
 * and obstructing `[data-notify="container"]` toasts whenever they intercept user interactions.
 */
export async function installOverlayGuards(page: Page): Promise<void> {
  if (registeredOverlayPages.has(page)) {
    return;
  }
  registeredOverlayPages.add(page);

  await page.addLocatorHandler(page.locator(BLOCKED_POPUP_SELECTOR).first(), async () => {
    await dismissFeatureUpdateModal(page);
  });

  await page.addLocatorHandler(
    page.locator('[data-notify="container"].alert-danger, [data-notify="container"].alert-warning').first(),
    async (toast) => {
      const dismissBtn = toast
        .locator('[data-notify="dismiss"], button.close')
        .locator('visible=true')
        .first();
      if ((await dismissBtn.count()) > 0) {
        await dismissBtn.click({ force: true }).catch(() => {});
      }
      await toast.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {});
    }
  );
}

/**
 * Explicitly dismisses any visible `#newFeatureUpdate` announcement dialog and non-success
 * `[data-notify="container"]` alerts (preserving `.alert-success` toasts for explicit assertions).
 */
export async function dismissBlockingOverlays(
  page: Page,
  options: { includeSuccessToasts?: boolean } = {}
): Promise<void> {
  await installOverlayGuards(page);
  await dismissFeatureUpdateModal(page);

  const toastSelector = options.includeSuccessToasts
    ? '[data-notify="container"] [data-notify="dismiss"]'
    : '[data-notify="container"]:not(.alert-success) [data-notify="dismiss"]';

  const dismissButtons = page.locator(toastSelector);
  const count = await dismissButtons.count().catch(() => 0);
  for (let i = 0; i < count; i++) {
    const btn = dismissButtons.nth(i);
    if (await btn.isVisible().catch(() => false)) {
      await btn.click({ force: true }).catch(() => {});
    }
  }
}
