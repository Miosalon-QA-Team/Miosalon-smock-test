# MioSalon Smoke Test — Common Environment & Execution Prompt

Use this single common instruction file to run or automate the MioSalon Appointment & Billing smoke test suite across **QA**, **Dev**, or **Prod (Live)**.

---

## 1. Select Target Environment

Specify the target environment when instructing a run (or pass `ENV` to Playwright):

- **QA:** `Run smoke test on QA` (`ENV=qa`)
- **Dev:** `Run smoke test on Dev` (`ENV=dev`)
- **Prod (Live):** `Run smoke test on Prod` (`ENV=prod`)

All environment settings are stored centrally in:
- [config/environments.json](../../config/environments.json)
- [config/env.ts](../../config/env.ts) (`resolveEnv()` / `env`)
- [Miosalon Smoke test TC.xlsx](../test-cases/Miosalon%20Smoke%20test%20TC.xlsx) (`Environments` sheet)

| Env Key (`ENV`) | Environment | Base URL | Login URL | Username | Password | Outlet ID | Pre-set Cookie |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `qa` *(default)* | QA | `https://qa.miostack.com` | `https://qa.miostack.com/login` | `svpsmockautomation@waffor.com` | `1` | `780655` | `scp=1` (`domain: qa.miostack.com`) |
| `dev` | Dev | `https://dev.miostack.com` | `https://dev.miostack.com/login` | `svpsmockautomation@waffor.com` | `1` | `780655` | `scp=1` (`domain: dev.miostack.com`) |
| `prod` | Prod (Live) | `https://www.miosalon.com` | `https://www.miosalon.com/login` | `svpsmockautomation@waffor.com` | `1` | `774739` | `scp=1` (`domain: www.miosalon.com`) |

> **Cookie & CAPTCHA Rule:** Pre-set the configured cookie on the Playwright browser context (`path: "/"`, `secure: true`) before navigating to `{{LOGIN_URL}}` (or `{{BASE_URL}}/` -> top-right `Login`). If a CAPTCHA prompt still appears during execution, stop and report it (or let the user complete it in headed mode) — never attempt to solve or bypass a live CAPTCHA gate programmatically.

---

## 2. Shared Smoke Test Data (Parameterized Across QA / Dev / Prod)

- **Branch / Outlet:** Select outlet by `Outlet ID` (`780655` for **QA / Dev**, `774739` for **Prod**)
- **Client:** `Vinoth S` (`+91 9940810382`, Client ID: `45434534`)
- **Primary Service:** `Hair Cut` (Staff: `Rita`, Resource: `Room 1`)
- **Secondary Service (Edit / Billing Flow):** `Hair Colouring` (Staff: `John`, Resource: `Room 2`)
- **Date & Time:** Always use **Current Date (`{{CURRENT_DATE}}` / Today)** and **Current Time (`{{CURRENT_TIME}}` / current or next available slot)** when creating appointments and completing Quick Sale / Billing — never hardcode fixed past dates or times.
- **Payment Mode:** `Cash` (full amount matching `Grand Total`, `Payable Amount: ₹ 0`)

---

## 3. End-to-End Smoke Test Flow (Aligned with `docs/inputs/MioSalon Login.mp4` & `docs/test-cases/Miosalon Smoke test TC.xlsx`)

1. **Login & Branch Selection (Scenarios A & B):**
   - Set environment cookie, navigate to `{{LOGIN_URL}}`, sign in with `{{USERNAME}}` / `{{PASSWORD}}` (`svpsmockautomation@waffor.com` / `1`).
   - Confirm redirect to `{{BASE_URL}}/product/feature/appointment` and select the branch matching `{{OUTLET_ID}}` (`780655` for QA/Dev, `774739` for Prod).
2. **Create & View Appointment (Scenarios C & D):**
   - Click `+` -> `New Appointment`, verify/use the **current date (`{{CURRENT_DATE}}`)** and **current/next available time (`{{CURRENT_TIME}}`)**, search client `+91 9940810382` (`Vinoth S`), add `Hair Cut` with Staff `Rita` and Resource `Room 1`.
   - Click `Proceed Appointment` -> verify `Appointment Summary` -> click `Save` -> confirm toast `Appointment created successfully`.
   - Click the newly created appointment card on the Calendar (`{{CURRENT_DATE}}`) to open the **Appointment Summary card popup** and run **Rules `1.A.1` & `1.A.2`**.
   - *(Optional full-regression flow)* Click `Edit`, add `Hair Colouring` (Staff `John`, Resource `Room 2`), click `Proceed Appointment` -> `Update`.
3. **Reports -> Service List Check (Scenario E):**
   - Navigate to `{{BASE_URL}}/product/feature/reports/appointment_and_sales`, switch dropdown to `Service List` (filtered for `Today` / `{{CURRENT_DATE}}`), click `View`, and run **Rule `1.B.1`**.
4. **Convert Appointment to Bill via Raise Sale & Checkout (Scenario F):**
   - Return to `Appointment`, open the appointment card popup, click `Raise Sale`, verify billing date matches **Current Date (`{{CURRENT_DATE}}`)**, and run **Rule `2.A.1`** on `{{BASE_URL}}/product/feature/quicksale_new/.../ap`.
   - Verify `Billing Summary` (`Sub Total`, `Tax`, `Grand Total`), confirm `Cash` payment covers `Grand Total` (`Payable Amount: ₹ 0`), and click `Checkout`.
5. **Generated Invoice Validation (Scenario G):**
   - On `{{BASE_URL}}/product/feature/invoice/.../pl`, run **Rule `2.B.1`**.
6. **Reports -> Sales List & Invoice Edit Flow (Scenarios H, I & J):**
   - Navigate to `{{BASE_URL}}/product/feature/reports/appointment_and_sales` (`Sales List`), locate the generated bill, and run **Rule `2.C.1`**.
   - *(Optional full-regression flow)* Click `Edit` -> verify edit warning banner & `Payable Amount: ₹ 0` -> click `Checkout` -> confirm `(Corrected Bill)` badge.

---

## 4. Mandatory Validation & Alert Rules (From [validation-prompt.md](./validation-prompt.md))

During every automated run and tracking sheet update, validate every checkpoint below. **If any check fails or any flagged issue appears, immediately capture a screenshot and trigger an alert/notification.**

### 1. After Creating an Appointment
- **A. Appointment Screen — Appointment Summary Card Popup**
  1. **Rule `1.A.1` — Processing Label Check:** Verify that the `"Processing"` label is **NOT** displayed on the Appointment Summary card popup.
     - *Alert Rule:* If the `"Processing"` label is shown, capture a screenshot and notify immediately.
  2. **Rule `1.A.2` — Action Buttons Check:** Verify that both the `"Edit"` and `"Raise Sale"` buttons are visible on the Appointment Summary card popup.
     - *Alert Rule:* If either `"Edit"` or `"Raise Sale"` is not displayed, capture a screenshot and notify immediately.
- **B. Reports Module -> Service List**
  1. **Rule `1.B.1` — Appointment Record & Paid Status Check:** Navigate to `Reports -> Service List` and verify that the newly created appointment details appear and that `"Paid Status"` is shown as `"Unpaid"` (not stuck in `"Unprocessing"`).
     - *Alert Rule:* If the created appointment details are missing, or if `"Paid Status"` shows `"Unprocessing"` (instead of `"Unpaid"`), capture a screenshot and notify immediately.

### 2. After Converting the Appointment to a Bill (`Raise Sale`)
- **A. Billing (Quick Sale) Screen**
  1. **Rule `2.A.1` — Navigation & Pre-filled Details Check:** After clicking `"Raise Sale"`, verify that the application navigates properly to the Billing (`Quick Sale`) screen and accurately displays the **Customer, Service, Staff, and Price** details.
     - *Alert Rule:* If page navigation fails or any Customer, Service, Staff, or Price detail is missing or incorrect, capture a screenshot and notify immediately.
- **B. Invoice Screen**
  1. **Rule `2.B.1` — Invoice Details Check:** After completing checkout/billing, verify that the generated Invoice loads properly and accurately displays the **Customer Name, Mobile Number, and Service** details.
     - *Alert Rule:* If the Invoice fails to load or any Customer Name, Mobile Number, or Service detail is missing or incorrect, capture a screenshot and notify immediately.
- **C. Reports Module -> Sales List**
  1. **Rule `2.C.1` — Action Column Check:** Navigate to `Reports -> Sales List` and verify that the `"Action"` column for the generated invoice displays `"Edit"` (and **not** `"Unprocessing"`).
     - *Alert Rule:* If the `"Action"` column displays `"Unprocessing"` or fails to show `"Edit"`, capture a screenshot and notify immediately.
