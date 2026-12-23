# FieldTrack · Employee expenses

## Employee workflow

Open **Home → Quick actions → Expenses**. The total uses today's expense date in Asia/Dhaka. Use **Show day** to review a date, or **Recent history** for all your entries in descending expense-date order. Add as many separate entries as needed per day. A shift, location and receipt are not required.

Use an expense date through today in Dhaka, an amount from ৳0.01 to ৳99,999,999.99 with at most two decimal places and a description of up to 1,000 characters. Amounts are stored as integer poisha. The server cannot independently verify a purchase.

- **Transportation** requires From and To (58 characters each) and a transport type. Choose Bus, Rickshaw, CNG, Train, Motorcycle, Ride Sharing or Other.
- **Accommodation** requires a hotel or accommodation name, location, check-in and check-out. Use YYYY-MM-DD. Check-out must follow check-in. The app and server calculate calendar nights independently. Enter the total for the stay.
- **Other** requires an expense title. Titles, accommodation names and locations allow up to 120 characters each.

Switching categories keeps the expense date, amount and description and clears category-specific inputs. Older records retain the original title and vendor editor, including Fuel, Meals and Parking. These categories remain available in report filters.

If the server reply is lost, reopen Expenses with the same account and use **Retry submission**. The app keeps one outstanding request in app-local AsyncStorage, scoped by Firebase project, mode, emulator host, company and employee. The app removes it after confirmation or a definitive validation or version error. Clearing app data or uninstalling removes this recovery information. Check the server history before re-entering a claim on a different device.

For a pending entry from an older app, retry first. If the original was recorded, the server confirms its receipt. If it was never recorded, review the original category, title and vendor shown above the new form. Retired categories default to Other for review. Include any vendor information you need in the description. Submit explicitly to keep the original reference.

Use **Correct expense** to submit a new version. The original reference and submission time remain unchanged. **View correction history** shows the saved versions, newest first. If another correction already succeeded, refresh and review the latest version. Neither employees nor admins can delete entries or edit history.

## Company admin workflow

Open **Home → Employee Expenses** or **More → Employee Expenses**. The dashboard starts on today in Dhaka. Select **Filters** for Today, 7, 30 or 90 days, or enter an inclusive custom range within those 90 calendar days. Combine employee, department and category filters. Select a department suggestion or enter the exact saved name for a former department. **Unspecified** matches a blank department at submission. An employee transfer does not reclassify older entries.

The dashboard shows the submitted amount, entry count and category totals. Historical categories appear when present. Select **By employee** or **By day** for breakdowns. Detail pages contain up to 20 entries. **View correction history** includes earlier versions. Refresh to see later submissions and corrections. Only the latest version contributes to totals. Submission does not imply approval, payment or reimbursement.

Pick a private writable folder for reports. Share files only with authorized recipients.

- **Excel** includes Report Overview, Employee Summary, Category Summary, All Expenses, Transportation, Accommodation and Other Expenses. All Expenses includes Fuel, Meals and Parking. Add those historical amounts to the three category subtotals to reconcile the grand total. Worksheet totals reflect the applied app filters and remain fixed when filtering in Excel.
- **CSV** uses UTF-8 with a byte order mark. Import only rows with **Row type** equal to **Submitted expense** for analysis. Employee, category and grand totals follow the detail rows. Unrelated fields and unavailable details from older records remain blank. Spreadsheet operators in user text are escaped in CSV and written as literal strings in Excel.

## Operation and verification

Phase 3D-1 requires the updated local `submitExpense` callable and app together. New entries and revisions include a `details` map with a category discriminator and the relevant route or stay fields. The report title holds the route, accommodation name or expense title. Phase 3D-2 adds composite indexes in `firestore.indexes.json` for department queries and category aggregates. A hosted environment needs these indexes ready before rollout. No record migration or rules change is required.

The authenticated `submitExpense` callable rechecks Auth and the active employee profile, then writes `expenses/{id}` and an immutable `revisions/{requestId}` in a single transaction. The revision is the idempotency receipt. A correction must include the current version. Firestore rules restrict server-backed reads to active owners or company admins, including revisions, and deny client writes. Identity and department are snapshots from the employee's initial submission. Keep the callable, rules and composite indexes together for any future release. Production deployment requires separate approval.

The dashboard computes totals locally when the first page has fewer than 20 records. A full page triggers server counts and sums for each selected category (up to six queries). Opening Filters starts the existing employee roster subscription. On larger results the first employee or day breakdown reads the matching rows in pages of 250 and retains both breakdowns in memory. Exports use a separate single pass over matching records for all sheets and verify the admin again after the picker. An offline read or duplicate reference aborts the export. Aggregates and pages are independent reads. Refresh and regenerate if concurrent corrections change the selection. Report generation uses Android memory for matching rows and output bytes, so narrow the range for very large companies.

Run `npm run test:visits` for the isolated demo Auth, Firestore, Functions and Storage tests including expenses. Run `node --test tests/expense-report.test.cjs tests/attendance-report.test.cjs` for report and retry tests and `npx tsc --noEmit` for TypeScript. Use `npx expo export --platform android` with a fresh output directory for a JavaScript bundle check. On Android, verify the picker, file sharing, reconnection after losing a submission reply, correcting a previous date and opening the workbook in a spreadsheet viewer.
