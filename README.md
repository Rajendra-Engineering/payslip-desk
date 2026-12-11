# Payslip Desk

Monthly payslip checker and PDF maker for **Rajendra Engineering** and **RS Automation**.

- Hosted free on GitHub Pages. Login with Google (Gmail) through Firebase.
- The salary Excel is read **in the browser** and never uploaded. Firebase stores only: people and roles, rates, company details, employee details, language/reason choices, column choices, month status, the activity log, and the figures of **Final** months (kept 12 months, then emailed as an archive to the address set under *Company details → Archive email* – default `makudapathycibi@gmail.com` – and deleted).
- Main owner: `makudapathycibi@gmail.com` (fixed in `firestore.rules`, cannot be removed).

## Files

| File | What it is |
|---|---|
| `index.html` | The page |
| `core.js` | Excel reading, checks, payslip layout, PDF making |
| `app.js` | Google login, roles, shared data, month lock / Final, records, archive |
| `firebase-config.js` | Firebase project `payslip-desk-re` (not secret) |
| `assets/` | Rajendra logo and icon |
| `templates/` | Base Excel templates the tool fills in: `<CODE>_Salary_Template.xlsx` and `<CODE>_Employee_Details_Template.xlsx` (CODE = RE or RSA) |
| `firestore.rules` | Security rules – paste into Firebase |
| `apps-script/Code.gs` | Archive mailer – runs in the company Gmail |

## One-time setup

1. **GitHub Pages** – repo → Settings → Pages → Source: *Deploy from a branch* → Branch `main`, folder `/ (root)` → Save. The site appears at `https://<organization>.github.io/payslip-desk/` within a few minutes.
2. **Firebase authorized domain** – Firebase console → Authentication → Settings → Authorized domains → Add domain → `<organization>.github.io`.
3. **Security rules** – Firebase console → Firestore Database → Rules → replace everything with `firestore.rules` → Publish.
4. **First login** – open the site, sign in as the main owner. The tool saves the default rates and company details on first login.
5. **People** – add owners and up to 5 managers by Gmail under *People*. For each manager choose Rajendra, RS or both.
7. **Payslip email (one per company)** – sign in to `rajendraengg2018@gmail.com`, follow the steps at the top of `apps-script/Code.gs` (own secret word; owners' Gmails in `NOTIFY_TO`), and paste the web app URL and secret word under *Company details → Payslip email · Rajendra Engineering*. Repeat signed in to `rsautomation22@gmail.com` for RS Automation. Press *Send a test email* for each. Then add each employee's email in the **EMAIL** column of the Employee details sheet (or in *Records → Email payslips*).
6. **Archive email (optional, recommended)** – follow the steps at the top of `apps-script/Code.gs`, signed in as the Gmail that should send the archives. Under *Company details → Archive email*, enter where archives go (can be changed later), paste the web app URL and secret word, then *Send a test email*.

## Roles

| | Main owner | Owner | Manager |
|---|---|---|---|
| Upload, review, reasons, employee details, column choices | ✓ | ✓ | ✓ |
| Make payslips, mark a month Final, re-make payslips from records | ✓ | ✓ | ✓ |
| Change rates/ceilings and company details | ✓ | ✓ | view only |
| Reopen or archive a Final month | ✓ | ✓ | – |
| Email payslips to employees (Final months) | ✓ | ✓ | asks an owner to approve |
| Print payslips with the tear-off office copy | ✓ | ✓ | ✓ |
| Add / remove people | ✓ | ✓ | – |
| Can be removed | never | by owners | by owners |
| Companies | both | both | the ones ticked under *People* (Rajendra, RS or both) – the other company's data is blocked by the security rules |

## Employees and templates

- **Employees tab** (owners and managers): the master list per company – category (PF & ESI / Without PF & ESI), pay type, salary, email, language, UAN, ESI no., joining date, status.
  Add people, edit them, mark them as left (with the date) or active again. Owners can also delete. A manager's salary or pay type change waits for an owner's approval.
- **Payslips → Step 2 → Download**: the **salary sheet** for any month comes ready – month set, every current employee listed on the right sheet with pay type and salary. People marked as left drop off from the month after they leave. The **Employee details** file holds the whole list for bulk changes; upload it back in Step 2 or on the Employees tab.
- New names typed straight into a salary sheet are spotted on upload, with a button to add them to the list.
- When a template changes, replace the file in `templates/` (same name). Uploads made from an older template show a reminder to download the latest.

## Emailing payslips

- Mark the month **Final**, then *Records → Email payslips*. Each employee gets only their own PDF, from that company's Gmail, with replies going to the company address.
- The emailed payslip carries the clause: questions or disagreement → visit the office or email the company **by the second day after sending** (a Sunday deadline moves to Monday); otherwise the payslip is treated as accepted.
- The sent time, address and reply-by date are saved per employee. Failed emails can be fixed and sent again; *Test* sends a short check email.
- Managers press *Ask an owner to approve*; the owners get an email and see the request under Records. Only owners send.
- People without an email get a **printed** payslip with the tear-off office copy for their signature (*Print file for the … without email*).
- Free Gmail sends about 100 emails a day per account.

## OT rule

From November 2026, monthly OT = salary ÷ working days in the month ÷ 8 × OT hours (daily-rate staff: daily rate ÷ 12 × OT hours). Months before November 2026 are checked with the old 26-day rule.

## Updating the tool

Replace the changed files in the repo (Add file → Upload files → Commit). GitHub Pages republishes in a minute or two. Ask everyone to reload the page.
