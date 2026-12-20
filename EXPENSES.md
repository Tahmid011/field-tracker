# FieldTrack · Employee expenses

## Employee workflow

Open **Home → Quick actions → Expenses**. The total uses today's expense date in Asia/Dhaka. Use **Show day** to review a date, or **Recent history** for all your entries in descending expense-date order. Add as many separate entries as needed per day. A shift, location and receipt are not required.

Use a real calendar date through today in Dhaka. The date describes when the expense occurred. The server cannot independently verify a purchase. Enter ৳0.01 to ৳99,999,999.99 with at most two decimal places. Enter a purpose (120 characters), description (1,000) and optional vendor (120). The amount is stored as integer poisha.

If the server reply is lost, reopen Expenses with the same account and use **Retry submission**. The app keeps one outstanding request in app-local AsyncStorage, scoped by Firebase project, mode, emulator host, company and employee. The app removes it after confirmation or a definitive validation or version error. Clearing app data or uninstalling removes this recovery information. Check the server history before re-entering a claim on a different device.

Use **Correct expense** to submit a new version. The original reference and submission time remain unchanged. **View correction history** shows the saved versions, newest first. If another correction already succeeded, refresh and review the latest version. Neither employees nor admins can delete entries or edit history.

## Company admin workflow

Open **Home → Employee Expenses** or **More → Employee Expenses**. Choose a date range, employee and category, then apply filters. The total covers all matching submissions. Switch between employee, category and day breakdowns. Detail pages contain up to 20 entries. Refresh to see later submissions and corrections.

Select dates within the last 90 Dhaka calendar days including today to save Excel or CSV. Pick a private writable folder and use Android Files to share the file only with authorized recipients. The Excel sheets are Report Overview, Employee Summary, Category Summary and Expense Details. CSV contains the detail rows followed by employee, category and overall totals. Exclude summary rows when importing CSV for analysis. With filters applied, every total reflects that selection. Reports include the latest version of each entry once. Submission does not imply approval, payment or reimbursement.

## Operation and verification

The authenticated `submitExpense` callable rechecks Auth and the active employee profile, then writes `expenses/{id}` and an immutable `revisions/{requestId}` in a single transaction. The revision is the idempotency receipt. A correction must include the current version. Firestore rules restrict server-backed reads to active owners or company admins, including revisions, and deny client writes. Identity and department are snapshots from the employee's initial submission. Keep the callable, rules and composite indexes together for any future release. Production deployment requires separate approval.

The dashboard pages through matching server records for accurate breakdowns, retaining aggregates and one detail page. This incurs reads proportional to the filter size. Exports independently query the server in pages of 250 and check the admin again after the picker. An offline read fails the report. Firestore pages are separate reads. Refresh and regenerate if concurrent corrections change the range during export. Report generation uses Android memory for matching rows and output bytes, so narrow the range for very large companies.

Run `npm run test:visits` for the isolated demo Auth, Firestore, Functions and Storage tests including expenses. Run `node --test tests/expense-report.test.cjs tests/attendance-report.test.cjs` for report and retry tests and `npx tsc --noEmit` for TypeScript. Use `npx expo export --platform android` with a fresh output directory for a JavaScript bundle check. On Android, verify the picker, file sharing, reconnection after losing a submission reply, correcting a previous date and opening the workbook in a spreadsheet viewer.
