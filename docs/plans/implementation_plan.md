# MioSalon Playwright Automation — Staged Implementation Plan

This plan defines how to split the **10 Test Scenarios (`TS_01`–`TS_10`)** and **31 Test Cases (`TC_01`–`TC_31`)** in [Miosalon Smoke test TC.xlsx](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/docs/test-cases/Miosalon%20Smoke%20test%20TC.xlsx) into modular Playwright TypeScript stages that run cleanly across **QA**, **Dev**, and **Prod** using [env.ts](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/config/env.ts) and [environments.json](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/config/environments.json).

---

## 1. Recommended Splitting Strategy

Avoid both extremes—**do not** write 36 separate login-to-logout scripts (too slow and brittle), and **do not** put all 36 cases into one monolithic file (hard to debug and maintain). Instead, split by **business domain + data lifecycle**:

```mermaid
flowchart LR
    S1["Stage 1: Core Setup & Alert Utils"] --> S2["Stage 2: Auth & Branch (TS_01 - TS_02)"]
    S2 --> S3["Stage 3: Appointment & Service List (TS_03 - TS_05)"]
    S3 --> S4["Stage 4: Quick Sale, Invoice & Sales List (TS_06 - TS_08)"]
    S4 --> S5["Stage 5: Edit Invoice & Corrected Bill (TS_09 - TS_10)"]
```

### Splitting Principles
1. **Shared Foundation + Auth Fixture (`auth.setup.ts`):**
   - Validate Login & Branch Selection explicitly in `TS_01`–`TS_02`, and reuse a context fixture that pre-sets the environment cookie (`scp=1`) and signs in once per spec chain (or via `storageState` after selecting `Outlet ID`: `780655` for QA/Dev, `175640` for Prod).
2. **Tagging into Two Execution Tiers (`@smoke` vs `@regression`):**
   - **`@smoke` (Release Gate — Critical Path):** Runs the continuous happy-path flow covering `TS_01` -> `TS_02` -> `TS_03` -> `TS_04` -> `TS_05` -> `TS_06` -> `TS_07` -> `TS_08`, enforcing all **6 mandatory alert rules** (`1.A.1`, `1.A.2`, `1.B.1`, `2.A.1`, `2.B.1`, `2.C.1`).
   - **`@regression` (Full 31-Case Suite):** Includes partial-payment validation (`TC_21`), search filters (`TC_26`), and Edit Invoice / Corrected Bill (`TS_09`–`TS_10`, `TC_28`–`TC_31`).
3. **Dynamic Runtime Data (No Hardcoded Dates or Invoice Numbers):**
   - Never hardcode `03 Dec, 2026` or `INV/26-27/134`. Capture the newly created appointment time slot, generated `Invoice #`, and invoice UUID URL during the test run and pass them forward via a typed `RunState` object.
4. **1-to-1 Traceability with Excel IDs:**
   - Prefix every Playwright `test()` title with `[TS_xx][TC_yy]` (e.g., `[TS_04][TC_10] [Smoke Rule 1.A.1] ...`) so failures map directly back to [Miosalon Smoke test TC.xlsx](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/docs/test-cases/Miosalon%20Smoke%20test%20TC.xlsx).

---

## 2. Target Folder Structure

```text
Miosalon Smoke Test Automation/
├── config/
│   ├── environments.json          # Already created (QA, Dev, Prod + shared test data)
│   └── env.ts                     # Already created (ENV=qa|dev|prod resolver)
├── pages/                         # Page Object Models (1 per screen/modal)
│   ├── LoginPage.ts               # TS_01
│   ├── BranchModal.ts             # TS_02
│   ├── AppointmentPage.ts         # TS_03, TS_04 (Calendar, New/Edit Appointment, Summary Popup)
│   ├── ReportsPage.ts             # TS_05 (Service List), TS_08 (Sales List)
│   ├── QuickSalePage.ts           # TS_06 (Raise Sale Billing), TS_09 (Edit Invoice)
│   └── InvoicePage.ts             # TS_07 (Invoice View), TS_10 (Corrected Bill)
├── utils/
│   ├── cookieSetup.ts             # Applies env.cookies before navigation; handles CAPTCHA pause
│   ├── smokeAlert.ts              # Captures screenshot + triggers alert on Rule 1.A.1–2.C.1 failure
│   └── runState.ts                # Stores dynamic Appointment slot, Invoice #, Invoice URL
├── fixtures/
│   └── testFixtures.ts            # Injects env, POMs, authenticated context, and smokeAlert
├── tests/
│   ├── 01-auth-branch.spec.ts     # TS_01 (TC_01–TC_02) + TS_02 (TC_03)
│   ├── 02-appointment.spec.ts     # TS_03 (TC_04–TC_08) + TS_04 (TC_09–TC_14)
│   ├── 03-reports-service.spec.ts # TS_05 (TC_15–TC_16)
│   ├── 04-billing-invoice.spec.ts # TS_06 (TC_17–TC_21) + TS_07 (TC_22–TC_23)
│   ├── 05-sales-edit-bill.spec.ts # TS_08 (TC_24–TC_27) + TS_09–TS_10 (TC_28–TC_31)
│   └── smoke-e2e.spec.ts          # Single chained @smoke run across TS_01–TS_08 for fast release check
├── docs/                          # Reference inputs, manual test cases, prompts, and plans
│   ├── inputs/                    # MioSalon Login.mp4
│   ├── plans/                     # implementation_plan.md
│   ├── prompts/                   # SMOKE_TEST_MASTER_PROMPT.md, setup-prompt.md, validation-prompt.md
│   ├── test-cases/                # Miosalon Smoke test TC.xlsx
│   └── test-suite-run-commands.md # Test suite run comments/commands
├── playwright.config.ts           # Root config (reads env.ts, headed/video/screenshot settings)
└── package.json                   # Scripts: test:qa, test:dev, test:prod, smoke:qa, etc.
```

---

## 3. Stage-by-Stage Implementation Plan

### Stage 1: Foundation, Config Integration & Alert Engine
**Goal:** Establish Playwright TypeScript runner at the workspace root wired to [env.ts](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/config/env.ts), cookie pre-setup, and automated failure alerts.
- Initialize root `package.json` (`@playwright/test`, `typescript`, `@types/node`) with scripts:
  - `ENV=qa npx playwright test`, `ENV=dev npx playwright test`, `ENV=prod npx playwright test`
  - Separate `@smoke` vs `@regression` grep commands (`--grep @smoke`).
- Configure `playwright.config.ts`:
  - `baseURL: env.baseUrl`, `screenshot: 'only-on-failure'`, `video: 'retain-on-failure'`, `trace: 'retain-on-failure'`.
  - Keep `workers: 1` for stateful E2E appointment-to-invoice flows so parallel workers do not collide on the same staff/resource slots (`Rita` / `Room 1`, `John` / `Room 2`).
- Build `utils/cookieSetup.ts`:
  - Applies `env.cookies` (`scp=1`) onto `BrowserContext` before `page.goto(env.loginUrl)`.
  - Detects unexpected CAPTCHA prompt and pauses cleanly (or fails with a clear message) instead of hanging on timeouts.
- Build `utils/smokeAlert.ts` (enforcing [validation-prompt.md](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/docs/prompts/validation-prompt.md)):
  - Helper `assertSmokeRule(page, testInfo, ruleId, checkFn)` that catches rule failures, immediately saves a timestamped screenshot to `alerts/<env>/<ruleId>.png`, attaches it to the Playwright HTML report, and invokes a configurable notifier hook (console JSON alert + optional Webhook/Slack/Email URL via `ALERT_WEBHOOK_URL`).

---

### Stage 2: Authentication & Branch Selection (`TS_01` & `TS_02` -> `TC_01`–`TC_03`)
**Goal:** Automate login and branch selection independently and reliably across QA, Dev, and Prod.
- **`pages/LoginPage.ts`:** Implements the `headerLogin` fallback, `emailInput`, `passwordInput`, and `submitButton` flow merged into the TypeScript Page Object.
- **`pages/BranchModal.ts`:**
  - Select branch card dynamically by **`env.outletId`** (`780655` on QA/Dev, `774739` on Prod) rather than hardcoded branch title text alone.
- **Test file `tests/01-auth-branch.spec.ts`:**
  - `TC_01` `@smoke`: Login page controls & masked password visible without CAPTCHA blocking.
  - `TC_02` `@smoke`: Sign in with `svpsmockautomation@waffor.com` / `1` -> redirects to `/product/feature/appointment` showing `Choose a branch`.
  - `TC_03` `@smoke`: Select branch matching `Outlet ID {{OUTLET_ID}}` -> Calendar loads.

---

### Stage 3: Appointment Lifecycle & Service List Report (`TS_03`–`TS_05` -> `TC_04`–`TC_16`)
**Goal:** Automate booking, editing, Appointment Summary card popup validation, and Service List report checks.
- **`pages/AppointmentPage.ts`:**
  - Open `+ -> New Appointment`, search client `+91 9940810382` (`Vinoth S`), verify client summary card.
  - Add **`Hair Cut`** -> select Staff **`Rita`** and Resource **`Room 1`** -> `Proceed Appointment` -> `Save`.
  - Locate the created appointment card on Calendar, open Appointment Summary card popup, and click `Edit` to add **`Hair Colouring`** -> Staff **`John`** -> Resource **`Room 2`** -> `Proceed Appointment` -> `Update`.
- **`pages/ReportsPage.ts`:**
  - Navigate to `/product/feature/reports/appointment_and_sales`, switch dropdown to `Service List`, click `View`, inspect table rows.
- **Test files:**
  - `tests/02-appointment.spec.ts`:
    - Happy-path booking + popup checks (`TC_04`, `TC_05`, `TC_06`, `TC_07`, `TC_08`, `TC_09`)
    - **Mandatory Smoke Rules:**
      - `TC_10` `@smoke` (**Rule `1.A.1`**): Assert `"Processing"` label is NOT visible on Appointment Summary card popup (`smokeAlert` on failure).
      - `TC_11` `@smoke` (**Rule `1.A.2`**): Assert both `"Edit"` and `"Raise Sale"` buttons are visible (`smokeAlert` on failure).
    - Edit appointment flow (`TC_12`, `TC_13`, `TC_14`) adding `Hair Colouring` / `John` / `Room 2`.
  - `tests/03-reports-service.spec.ts`:
    - `TC_15` `@smoke`: `Service List` shows created/updated appointment rows.
    - `TC_16` `@smoke` (**Rule `1.B.1`**): Assert newly created appointment appears and `Paid Status` equals `"Unpaid"` (NOT `"Unprocessing"`, `smokeAlert` on failure).

---

### Stage 4: Billing (`Quick Sale`), Invoice & Sales List (`TS_06`–`TS_08` -> `TC_17`–`TC_27`)
**Goal:** Automate `Raise Sale` conversion through checkout, invoice verification, and `Sales List` Action check.
- **`pages/QuickSalePage.ts` & `pages/InvoicePage.ts`:**
  - Handle transition from Appointment Summary popup `Raise Sale` -> `/product/feature/quicksale_new/<id>/ap` (wait for async service/client auto-population observed in [MioSalon Login.mp4](file:///Users/vinothpandian/Documents/Miosalon%20Smoke%20Test%20Automation/docs/inputs/MioSalon%20Login.mp4)).
  - Read `Sub Total`, `Tax`, `Grand Total`, `Cash`, and `Payable Amount`.
  - Capture generated `Bill #INV/...` and `/product/feature/invoice/<id>/pl` URL on Checkout.
- **Test files:**
  - `tests/04-billing-invoice.spec.ts`:
    - `TC_17` `@smoke`: `Raise Sale` opens Quick Sale pre-populated.
    - `TC_18` `@smoke` (**Rule `2.A.1`**): Verify navigation succeeded and Customer, Services (`Hair Cut`, `Hair Colouring`), Staff (`Rita`, `John`), and Prices match (`smokeAlert` on failure).
    - `TC_21` `@regression`: Temporarily enter partial Cash (`200`), verify dynamic `Payable Amount` updates, then restore full Cash amount before Checkout.
    - `TC_19` & `TC_20` `@smoke`: Verify Billing Summary totals and complete Cash `Checkout`.
    - `TC_22` & `TC_23` `@smoke` (**Rule `2.B.1`**): Verify generated Invoice loads cleanly and displays accurate Customer Name, Mobile Number, and Service details (`smokeAlert` on failure).
  - `tests/05-sales-edit-bill.spec.ts` (Part 1 — `TS_08`):
    - `TC_24` `@smoke`: `Reports -> Sales List` lists the generated `INV/...` bill.
    - `TC_25` `@smoke` (**Rule `2.C.1`**): Verify `"Action"` column displays `"Edit"` (and NOT `"Unprocessing"`, `smokeAlert` on failure).
    - `TC_26` `@regression`: Search by exact `Invoice No` filters table to the generated bill.

---

### Stage 5: Edit Invoice, Corrected Bill & Reporting Polish (`TS_09`–`TS_10` -> `TC_28`–`TC_31`)
**Goal:** Complete invoice edit coverage, multi-tab handling, and end-to-end verification across all 3 environments.
- **Multi-tab handling (`TC_27`–`TC_29`):**
  - Clicking `Edit` in `Sales List` opens `/product/feature/quicksale_new/<id>/bill` in a **new browser tab** (`context.waitForEvent('page')`).
  - Verify yellow one-time edit Warning banner, locked existing service selectors, prior `Cash` carryover, and `Payable Amount: ₹ 0` (`TC_28`), then click `Checkout` (`TC_29`).
- **Corrected Bill & Lock Check (`TC_30`–`TC_31`):**
  - Verify red `(Corrected Bill)` badge on `/invoice/<corrected_id>/pl` (`TC_30`).
  - Return to `Reports -> Sales List` and verify the bill cannot be edited a second time (`TC_31`).
- **Smoke E2E Orchestrator (`tests/smoke-e2e.spec.ts`) & Verification:**
  - Compose POM methods into a clean `test.describe.serial` `@smoke` suite (`TS_01`–`TS_08`) that runs end-to-end in ~60–90 seconds per environment.
  - Validate dry-run execution on **Dev** (`ENV=dev`) and **QA** (`ENV=qa`), then verify HTML report + alert screenshots.

---

## 4. Mapping Summary: Manual Test Cases -> Automated Files

| Stage | Excel Scenarios | Excel Test Cases | Target Spec File | Mandatory Alert Rules |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1** | Setup & Config | — | `playwright.config.ts`, `utils/*`, `fixtures/*` | Alert + screenshot framework |
| **Stage 2** | `TS_01`, `TS_02` | `TC_01`–`TC_03` | `tests/01-auth-branch.spec.ts` | — |
| **Stage 3** | `TS_03`, `TS_04`, `TS_05` | `TC_04`–`TC_16` | `tests/02-appointment.spec.ts`, `tests/03-reports-service.spec.ts` | `1.A.1`, `1.A.2`, `1.B.1` |
| **Stage 4** | `TS_06`, `TS_07`, `TS_08` | `TC_17`–`TC_27` | `tests/04-billing-invoice.spec.ts`, `tests/05-sales-edit-bill.spec.ts` | `2.A.1`, `2.B.1`, `2.C.1` |
| **Stage 5** | `TS_09`, `TS_10` + E2E | `TC_28`–`TC_31` | `tests/05-sales-edit-bill.spec.ts`, `tests/smoke-e2e.spec.ts` | All 6 rules in `@smoke` run |

---

## 5. Verification Strategy
1. Run `ENV=dev npx playwright test --grep @smoke --headed` and confirm all 6 `validation-prompt.md` checkpoints pass on `dev.miostack.com` (Outlet `780655`).
2. Run `ENV=qa npx playwright test --grep @smoke --headed` on `qa.miostack.com` (Outlet `780655`).
3. Intentionally verify `smokeAlert` using a mock/negative assertion test to confirm screenshots and alert payloads fire cleanly upon rule failure.
4. Run full `@regression` suite (`TC_01`–`TC_31`) and inspect `playwright-report/index.html` traceability for every `[TS_xx][TC_yy]`.
