# WealthWise

Self-registration WealthWise beta PWA with verified Google sign-in and separate opt-in Gmail scanning. Netlify serves web/ and the server-side endpoints. The service worker caches only the application shell. Financial records need an internet connection.

## On your phone

Open the site, choose Install app and sign in with your own verified Google account. Income & expenses opens by default, with Add expense and Add income quick-entry buttons. On Android launchers that support shortcuts, press and hold the installed WealthWise icon to open Add expense, Add income, Paste SMS or Scan image. Some launchers also allow pinning individual shortcuts to the Home screen. Shortcuts open blank forms only; nothing is saved without confirmation.

- Use Paste SMS for one completed alert. Paste into the box or tap Paste from clipboard to go straight to review. No shortcut reads the clipboard by itself.
- Use Scan image on Income & expenses for receipts and transaction screenshots. Scan asset in Assets updates balances without creating transactions.
- Choose + Add New Category in the Category list of a transaction to save your own income or expense category without leaving the form. Names are unique per type, ignoring case and extra spaces.
- Open Gmail sync to choose sender addresses, confirm the last scan and set the saving mode. Auto-save records clear alerts. Review only queues every detected transaction. Check sync means a recent scan needs attention.

## Run and build

Use Node 24, npm install, npm test and npm run build. Use Netlify Dev with development-only credentials for a local integration. The build creates PNG icons and copies the font, English OCR model and WASM workers to web/. Receipt scans stay in the browser.

## Service configuration

- Configure APP_URL as the exact production origin without a trailing slash. Register APP_URL/api/gmail/callback for the Google web OAuth client. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, OWNER_EMAIL and a random 32-byte base64 TOKEN_ENCRYPTION_KEY on the server. The owner address must match the verified Google account. Sign-in uses a verified Google identity and a 30-day HTTP-only cookie. A first-time user gets an empty private workspace, with no email allowlist required. New public users are identified by Google’s stable subject ID, not by a mutable email address. Mailbox consent is independent. Self-registration is enabled by default. To temporarily close it, set the server-only BETA_SELF_REGISTRATION=false in Netlify and redeploy; in this mode BETA_ALLOWED_EMAILS can permit selected email addresses plus the owner. Do not put email addresses or secrets into repository files. The original owner identity can also be pinned to its verified Google subject with OWNER_GOOGLE_SUB, retaining the original workspace ID.
- Production uses WW_STORAGE=supabase, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and a random 48-byte base64url WW_STORE_TOKEN. Keep all secrets in environment settings. Install database/private.sql and then database/guard.sql once in an empty project with only the token's SHA-256 hex digest substituted. Apply database/beta.sql after those migrations. Do not reinstall or reset the existing singleton. Never expose ww_private as an API schema. The server checks ownership and sends its own credential, ignoring client-supplied credentials. The original owner's private document remains unchanged. New accounts are assigned independent private documents, identified only by the verified server session; new accounts start blank. Conditional revisions prevent silent overwrites. Preview stores are isolated. Do not switch providers to recover from a failed write.
- Optional BANK_SENDERS holds a comma-separated list of suggested addresses, shown only to the owner. Use the Gmail sync dialog to choose verified sender addresses and grant read-only Gmail access. For the original owner, new matching alerts are scanned every 15 minutes in production, up to ten messages per batch. Beta users use Scan now; their sender lists, tokens and alerts are separate. Messages that cannot be verified or do not look transactional are skipped. Clear alerts can post automatically. Uncertain amounts, possible duplicates and mismatched account balances require review. No automatic backfill. No email attachments are imported.
- Transactions update cash flow in the selected currency. Linking to a bank account, cash or credit card also changes the corresponding balance. Enter balances before linked transactions. The dashboard shows current net worth and selected-month income and expenses. Totals use the selected display currency when exchange rates are available. Otherwise only entries in the selected currency are included.
- Each private document has a 4 MB ledger limit. Before sharing with more users, verify Google OAuth consent and Test Users settings, and exercise database/BETA-VERIFY.md with two separate test Google accounts. The application accepts verified Google sign-in without a WealthWise email allowlist, but Google’s consent screen status and test-user configuration may still restrict Google sign-in or optional Gmail authorization. During beta, start with sample data and never enter passwords or full payment card numbers. The app does not include stock price feeds or automated transfers. Tests use synthetic examples and mocked identity, email and storage services.



### Deposits

Deposits need a deposit date and an annual interest rate (0 to 100, up to four decimals). This covers the built-in Deposit type and custom categories whose name contains "deposit" or "FD". Records saved earlier show "Not provided" until they are edited; balance updates from Scan asset do not require the details. Both are optional fields (`depositDate`, `interestRate`) in the workspace document, so no database migration is needed.

### Scheduled EMI payments

Confirm a due EMI using the actual payment amount, payment date, paying bank or cash account and verified outstanding loan balance. Choose an existing expense if the debit has already been imported, or use a matching pending Gmail alert or record a new debit. Similar debits require an explicit separate-payment confirmation; a linked EMI also warns on later imports and cannot be posted again without confirming a genuinely separate payment. The expense, account balance effect, loan balance, payment history and next schedule are saved as one revision-checked ledger update. The full bank-loan instalment is a monthly cash expense; the principal decrease is the change to the verified outstanding loan balance.

Earlier confirmation history is not automatically backfilled. Open the loan's payment history and record or link the missing expense against the confirmed instalment without changing the loan balance or schedule again. Verify the original account and bank statement before recording a historical debit.

### SIP and lump-sum funds

Asset Management groups recorded SIP plans under **SIP Funds** and other mutual funds under **Lump Sum Funds**. Holdings without an investment method are flagged for confirmation. INR SIPs can be linked to their exact AMFI scheme by code or name/ISIN search; manually enter the total allotted units. The server fetches the official AMFI latest NAV report, calculates the value from those units, and records the NAV date and up to 730 observed valuations. The daily function checks the owner's funds at 22:30 Dubai time and again at 08:30 for delayed data. Refresh NAV is available in the SIP group for all users; beta users refresh manually. No past valuations are reconstructed, and failed/older NAV downloads never overwrite the last verified NAV. SIP confirmations accept the new total units after allotment; existing unlinked SIP reminders remain supported.

