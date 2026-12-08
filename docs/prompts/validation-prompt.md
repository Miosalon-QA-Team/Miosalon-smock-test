MioSalon Smoke Test Automation — Appointment & Billing Validation Rules

During the automated MioSalon smoke test run (across the Appointment and Billing flows) and while updating the tracking sheet, validate every checkpoint below. If any check fails or any flagged issue appears, immediately capture a screenshot and trigger an alert/notification.

1. After Creating an Appointment
   A. Appointment Screen — Appointment Summary Card Popup
      1. Processing Label Check: Verify that the "Processing" label is NOT displayed on the Appointment Summary card popup.
         - Alert Rule: If the "Processing" label is shown, capture a screenshot and notify immediately.
      2. Action Buttons Check: Verify that both the "Edit" and "Raise Sale" buttons are visible on the Appointment Summary card popup.
         - Alert Rule: If either "Edit" or "Raise Sale" is not displayed, capture a screenshot and notify immediately.

   B. Reports Module -> Service List
      1. Appointment Record & Paid Status Check: Navigate to Reports -> Service List and verify that the newly created appointment details appear and that "Paid Status" is shown as "Unpaid" (not stuck in "Unprocessing").
         - Alert Rule: If the created appointment details are missing, or if "Paid Status" shows "Unprocessing" (instead of "Unpaid"), capture a screenshot and notify immediately.

2. After Converting the Appointment to a Bill (Raise Sale)
   A. Billing (Quick Sale) Screen
      1. Navigation & Pre-filled Details Check: After clicking "Raise Sale", verify that the application navigates properly to the Billing screen and accurately displays the Customer, Service, Staff, and Price details.
         - Alert Rule: If page navigation fails or any Customer, Service, Staff, or Price detail is missing or incorrect, capture a screenshot and notify immediately.

   B. Invoice Screen
      1. Invoice Details Check: After completing checkout/billing, verify that the generated Invoice loads properly and accurately displays the Customer Name, Mobile Number, and Service details.
         - Alert Rule: If the Invoice fails to load or any Customer Name, Mobile Number, or Service detail is missing or incorrect, capture a screenshot and notify immediately.

   C. Reports Module -> Sales List
      1. Action Column Check: Navigate to Reports -> Sales List and verify that the "Action" column for the generated invoice displays "Edit" (and not "Unprocessing").
         - Alert Rule: If the "Action" column displays "Unprocessing" or fails to show "Edit", capture a screenshot and notify immediately.
