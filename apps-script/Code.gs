/**
 * Payslip Desk – mailer (one script, used for three jobs)
 *   • Archives      – installed in the Gmail that sends archives (e.g. makudapathycibi@gmail.com)
 *   • Payslips      – installed once in each company Gmail (rajendraengg2018@gmail.com, rsautomation22@gmail.com);
 *                     every employee gets their own payslip from that Gmail
 *   • Approval note – when a manager asks to email payslips, a short note goes to the owners in NOTIFY_TO
 *
 * Setup (signed in as the Gmail that should send):
 *  1. Go to https://script.google.com → New project. Name it "Payslip Desk mailer".
 *  2. Replace everything in Code.gs with this file.
 *  3. Change SECRET below to a word only owners know (letters and numbers, 12+ characters).
 *  4. In NOTIFY_TO, list the owners' Gmails that should get "approval needed" emails, and put the company name in COMPANY.
 *  5. Deploy → New deployment → type "Web app".  Execute as: Me   ·   Who has access: Anyone
 *     Click Deploy, allow the permissions, and copy the Web app URL.
 *  6. In Payslip Desk → Company details paste the URL and the same secret word
 *     (Archive email for the archive Gmail; Payslip email · <company> for a company Gmail). Save, then send a test.
 *
 * Updating an existing script: paste this file, change SECRET and NOTIFY_TO again, then
 * Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy. The URL stays the same.
 *
 * Free Gmail can send about 100 emails a day from each account.
 */
const SECRET = 'CHANGE-ME-to-a-long-secret-word';
const NOTIFY_TO = ['makudapathycibi@gmail.com'];
const COMPANY = 'Payslip Desk';   // e.g. 'Rajendra Engineering' – used in the approval note
const TOOL_URL = 'https://rajendra-engineering.github.io/payslip-desk/';
const MAX_BYTES = 24 * 1024 * 1024;
const MAX_NOTIFY_PER_DAY = 20;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents || '{}');

    if (SECRET.indexOf('CHANGE-ME') === 0 || SECRET.length < 12) return reply({ ok: false, error: 'Set a secret word (12+ characters) in the mailer script first.' });

    // Approval note to the owners: no secret needed, but it goes only to NOTIFY_TO, the wording is fixed here,
    // and it is limited to MAX_NOTIFY_PER_DAY.
    if (req.action === 'notify') {
      const cache = CacheService.getScriptCache();
      const key = 'notify-' + Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyyMMdd');
      const n = Number(cache.get(key) || 0);
      if (n >= MAX_NOTIFY_PER_DAY) return reply({ ok: false, error: 'Too many approval notes today.' });
      cache.put(key, String(n + 1), 6 * 3600);
      const to = NOTIFY_TO.filter(function (x) { return EMAIL_RE.test(x); }).join(',');
      if (!to) return reply({ ok: false, error: 'NOTIFY_TO is empty in the mailer script.' });
      const month = /^\d{4}-\d{2}$/.test(String(req.month)) ? String(req.month) : '?';
      const count = Math.max(0, Math.min(999, parseInt(req.count, 10) || 0));
      const by = String(req.by || '').toLowerCase().replace(/[^a-z0-9@._+-]/g, '').slice(0, 80);
      MailApp.sendEmail({ to: to, subject: '[Payslip Desk] Approval needed: ' + COMPANY + ' payslip emails ' + month,
        body: by + ' asked to email the ' + month + ' payslips of ' + COMPANY + ' to ' + count + ' employees.\n\n' +
              'Open Payslip Desk → Records to check and approve:\n' + TOOL_URL,
        name: 'Payslip Desk' });
      return reply({ ok: true });
    }

    if (!req.token || req.token !== SECRET) return reply({ ok: false, error: 'Wrong secret word.' });
    const to = String(req.to || '').toLowerCase().trim();
    if (!EMAIL_RE.test(to)) return reply({ ok: false, error: 'Not a valid email address: ' + to });
    let total = 0;
    const attachments = (req.files || []).map(function (f) {
      const bytes = Utilities.base64Decode(f.b64);
      total += bytes.length;
      return Utilities.newBlob(bytes, f.mime || 'application/octet-stream', f.name || 'file');
    });
    if (total > MAX_BYTES) return reply({ ok: false, error: 'Attachments are larger than 24 MB.' });
    if (MailApp.getRemainingDailyQuota() < 1) return reply({ ok: false, error: "Gmail's daily sending limit is used up. Try again tomorrow." });
    const msg = {
      to: to,
      subject: String(req.subject || 'Payslip Desk').slice(0, 200),
      body: String(req.body || ''),
      attachments: attachments,
      name: String(req.name || 'Payslip Desk').slice(0, 80)
    };
    const replyTo = String(req.replyTo || '').trim();
    if (EMAIL_RE.test(replyTo)) msg.replyTo = replyTo;
    MailApp.sendEmail(msg);
    return reply({ ok: true, sent: attachments.length, quotaLeft: MailApp.getRemainingDailyQuota() });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function doGet() { return reply({ ok: true, service: 'Payslip Desk mailer' }); }

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
