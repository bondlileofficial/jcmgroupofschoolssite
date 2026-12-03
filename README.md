# JCM Group of Schools

## Dashboard sessions

The dashboard signs users out 10 minutes after sign-in, even while they are active. Reloading the page or refreshing the Supabase token does not extend the deadline. The login fields are cleared when the dashboard signs out; browser password managers may still offer or fill saved credentials. Unsaved form edits should be saved before the deadline. Pending queued database saves are attempted before Supabase sign-out, and a failure is reported.

The deadline is enforced by the browser, including when a suspended page becomes active again; it is not a server-side limit on the Supabase token. Existing sessions without a recorded deadline must sign in again after this feature is deployed.

## Student records

Student records are stored in the `students` array within the shared Supabase `jcm_portal_state` JSON document. Adding, editing or deleting a student from the Students page waits for a database save before showing success; an error offers a retry. The browser also keeps a local copy. The shared document uses last-writer-wins saves, so simultaneous edits from different devices can overwrite one another.

The Students list numbers the filtered results across pages. Administrators can edit a learner's admission number from the student profile; existing learners initially show their previous student ID. Admission numbers must be unique (ignoring case), and new learners may leave the field blank for an automatically generated number. The underlying student ID remains unchanged so linked records remain intact.

Students can be sorted by grade (girls first, then surname), name, surname or balance and filtered by name, surname, parent, phone, owing, class and status. Unknown genders follow girls and boys. Administrators can select **Import workbook learners** to review additions from the same private Google Drive workbook used for workbook sync. The import skips incomplete, unknown-grade, existing or potentially duplicate names and never updates existing learners. Imported learners are added to the primary campus with gender, guardian, phone, birth date and enrollment date left blank when absent from the source; these details can be edited later. Review and confirm before importing. Balances are not imported by this action; use **Sync workbook** to review fees separately. The shared document remains last-writer-wins, so avoid simultaneous edits during an import.

## Admissions

New applications include an editable application date and the intended year the learner starts the applied grade, defaulting to today and the current year. Both are shown in Admissions. Confirming an application copies its starting year to the student record without changing the existing enrollment-date or active-status behavior. Older applications without a starting year display a dash.

Administrators can edit application details using **Edit**. For an application linked to an enrolled student, changed matching details are also updated on the student record; other student details are preserved. The application date is not a student's enrollment date. If the linked student is missing, editing is blocked until the record is restored. Edits require a shared Supabase connection and report errors with a retry option if the save cannot be confirmed.

## Co-curricular filters

The learner activity balance table defaults to French and can be filtered by learner name, grade, activity and balance; choose Swimming or All activities to view those records. Learners are numbered across filtered pages, with the same number for both activity rows when showing all activities. Balance filters use the displayed activity balance, including workbook snapshots and subsequent payments. Records without a known balance are excluded from both owing and not owing results. The page no longer records activity payments manually; sync the workbook to update totals. Existing activity payment records are retained.
The Fees page filters by term, learner name or ID, grade, parent or guardian, gender and owing status. The dashboard's main campus selector also controls which learners appear. Both tables show up to 12 learners per page; matching French and swimming rows stay on the same page. Fees learners are numbered across the filtered pages. Fees totals and bulk invoices use all matching learners, not only the current page. The Fees page no longer has a form for collecting new payments; sync the workbook to update its totals. Existing recorded payment history remains available and editable. Learner details are edited on the Students page, not the Fees page.

## Payslips

In **HR & Staff Management → Payroll**, administrators can run payroll and download each staff member's payslip as a PDF; directors can download recorded payslips. New payroll runs save each employee's salary and details as a snapshot, so later staff edits do not change past payslips. The document shows the recorded monthly salary only; deductions, allowances and net pay are not captured by the system. Earlier payroll runs did not record individual amounts and therefore cannot produce reliable payslips. PDFs are generated in the browser and are not uploaded or emailed.

## Fee invoices

On **School Fees**, administrators can select **Invoice** for one active primary learner or **Invoices for filtered primary learners** for all active primary learners matching the current campus, name and grade filters. The supplied Primary School template and bank details are used only for primary learners. Each learner receives a separate PDF; the browser may require permission for multiple downloads.

Run [supabase-invoice-numbers.sql](supabase-invoice-numbers.sql) in the Supabase SQL Editor before generating invoices. The signed-in administrator must have `role: Admin` in trusted Supabase **app_metadata**. Number allocation requires a shared database connection and starts at `jcm-2027/001`, increasing across users and devices. The `2027` prefix remains fixed; it does not reset yearly. Numbers are reserved when downloading, not during review. A failed or interrupted download can leave gaps; retry in the same dialog to reuse allocated numbers. Do not reset the counter.

Choose existing balances only, or enter tuition, French and swimming charges applied uniformly to each selected learner for a chosen new term and year. The invoice has no registration row or registration charge. Other is N/A. Enter the applicable terms and years for each nonzero fees, French or swimming balance: aggregate balances do not contain a reliable term breakdown. Outstanding Bal shows the combined balance and its categories and periods, or N/A when none exist. Negative balances are credits. Missing French or swimming balances are treated as zero and identified in both review and the document; sync the workbook first if needed. Review totals before downloading: balances are snapshotted at review time. Generation does not update the fees ledger, record charges, save invoices or send them.

The system fills the supplied Word document in `System/invoice` and generates a clear, selectable-text PDF from its contents and logo. The PDF reproduces the layout using the built-in Helvetica font at the template's 11-point body size; it is not a native Word-to-PDF conversion and does not embed the Word template's Aptos font. Entered text is capitalized. The outstanding-balance row expands and wraps for long descriptions; very long invoices can continue onto another page.

## Profile pictures

Run [supabase-profile-pictures.sql](supabase-profile-pictures.sql) in the Supabase SQL Editor for the dashboard's project before deploying this feature. Signed-in Supabase users can choose **Upload profile picture** under **Settings**, upload a JPEG, PNG or WebP image up to 8 MB, adjust its zoom and position, and save the square crop. The 256-pixel JPEG is stored in `jcm_user_profiles`; row-level security limits each account to its own picture. Profile pictures require Supabase sign-in and are not saved for local demo accounts. The picture appears in place of the logo on the user's own dashboard; the logo returns when no picture is available.

## Communication setup

The Communication dashboard sends SMS through the Netlify `send-sms` function. It supports manually entered phone numbers and saved parent/staff groups, with up to 1,000 unique numbers per send. Sends are split into batches of 100 to keep each function request bounded. Per-recipient accepted/failed results are stored in the shared Supabase `jcm_portal_state` message log; no database schema change is needed. An “accepted” result means SMSX accepted the request; it is not a delivery receipt.

Set `SMSX_BEARER_TOKEN` privately in Netlify. Never place the token in browser code or commit it. The function checks the trusted Supabase `app_metadata.role` server-side for administrators. A temporary tester allowlist is configured for SMS testing; remove this exception after testing.

After a send, the page refreshes only once its log has been saved to Supabase. Opening an SMS log checks the SMSX delivery status for recipients with provider message IDs; use **Refresh delivery status** to check again. Older messages or responses without an ID cannot be checked. Delivery checks are restricted to the same administrators and temporary tester who can send SMS.

WhatsApp and email are shown as channels but cannot send until their provider integrations and private Netlify credentials are configured. Email can use saved staff addresses or a manually entered address. Parent email addresses are not currently captured in learner records.

## Workbook sync

Administrators can use **Sync workbook** on School Fees or Co-curricular Activities. It reads the private Google Drive XLSX workbook's `2026 Fees` tab and presents a review before applying any totals. Fees paid comes from columns G-I, French paid from M-O, and swimming paid from S-U. Owing amounts come from X, Y and Z respectively. Paid totals and owing amounts are imported independently, without creating transaction records. The sync is one-way and runs only when requested. It matches full names exactly (ignoring case and repeated spaces). For an unmatched name, an administrator can select an existing learner in the review and save that match by applying the review. Verify their identity first: similar names may be different people. Duplicate workbook names, incomplete names and conflicting matches are skipped. Missing or uncalculated values and suspicious cross-row charge formulas are skipped and flagged for review; a previous value is retained where available.

The learner tables show the charge from F, L or R, each term's paid amount, the total paid and the balance. Activity payments recorded locally are assigned to a term by date (January-April, May-August, September-December). Older activity snapshots may need another sync before local changes can be shown by term.

If an owing cell has no cached result, the sync calculates it only when X/Y/Z references the same-row J/P/V cell and that cell matches the expected same-row charge-minus-term-payments formula. These calculated values are flagged during review; unrecognized formulas, unavailable inputs and suspicious cross-row charges remain skipped.

Reviewed totals are saved to the shared Supabase state without deleting or inventing payment transactions. Existing dashboard transactions remain in the ledger; changes to local payments after a sync adjust the imported totals. A later sync uses the workbook's totals as the new baseline. The workbook tab is for 2026 only; syncing is blocked when the dashboard year differs.

For private access, enable Google Drive API, grant the service account Viewer access to the workbook, and set `GOOGLE_SERVICE_ACCOUNT_JSON` as a private Netlify Production Functions environment variable. Do not commit the key or expose it in browser code. The function verifies the user's Supabase session and trusted administrator role before fetching the workbook.

Netlify deploys the current-runtime entry points in `netlify/modern-functions`; their shared adapters invoke the existing handlers in `netlify/functions`. This avoids the legacy Lambda compatibility-mode environment-variable limit while preserving the existing endpoint URLs.