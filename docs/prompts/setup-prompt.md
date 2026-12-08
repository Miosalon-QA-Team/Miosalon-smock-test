MioSalon Smoke Test Automation — Overview & Setup

For every MioSalon release, we conduct a smoke test covering appointment creation and billing completion. We plan to automate this smoke test suite using Playwright with TypeScript.

Application & Setup Details:
- URL: https://qa.miostack.com/login
- Username: vinothpandian@waffor.com
- Password: 1
- Cookie Setup: Set the cookie "SCP" to "1" when loading the website so that the CAPTCHA prompt does not appear.
