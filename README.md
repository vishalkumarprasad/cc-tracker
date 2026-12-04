# VKP's CC Tracker

A credit card due tracker that fills itself in from your bank emails in Gmail. No server, no dependencies to
install — it runs in the browser and talks only to Google.

## Getting started

Open the app over `http(s)://` (to try locally: `python3 -m http.server 8080` in this folder, then open
http://localhost:8080). The first time, the app is greyed out behind one button, **Connect Google**:

1. **Connect** — Google's account chooser, then one consent screen with two permissions: read your email
   (`gmail.readonly`) and the app's own hidden Drive folder (`drive.appdata` — it can't see anything else in Drive).
   Use the account that receives your credit card emails; it can be a separate, bank-only account.
2. **Setup** — if that account already has a saved setup, it's restored, your emails are read and you go straight
   to the app. Otherwise the app scans the last 3 months of Gmail for the cards in `cards.js` and lists the ones
   with at least one statement (a card without statements can't be tracked). Tick the ones to track and enter each card's annual fee (before GST; 18% GST is always added) and, if
   it isn't free, the month it renews. Each card's statement password pattern (`cards.js`) decides what else is
   asked: name on card, date of birth, mobile, or card digits (HSBC: last 6).
3. **Save & refresh** — the setup is saved in this browser and in a hidden file in that account's Drive, your
   emails are read — which adds what the statements show (credit limit, statement day, days to pay, last 4
   digits) to the saved setup — and the app shows just the cards you chose.

After that the app opens straight away with your saved data. The header has **Refresh** and **Log out**. The Google
sign-in is kept in memory only, so the first Refresh of a visit asks Google again (a quick popup, no consent
screen). On another device (or after clearing the browser) just Connect again: the setup comes back from Drive and
the rest is read from Gmail. To change the cards or their details, Log out and choose to delete the setup from
Drive, then connect again.

## Use

The look follows vishalkumarprasad.com: a slate background, the same blurred three-icon nav bar (Home · Monthly ·
Cards), frosted panels that lift on hover, Source Code Pro throughout and Iceland (the portfolio's name font) for
the app title. The three pages are stacked full-screen sections: scrolling or swiping snaps from one to the next,
and the nav icons jump straight to a page. Pages:

- **Home** — total outstanding split into billed and unbilled, then one table (highest outstanding first) with each
  card's outstanding, utilisation of its limit, annual fee (incl. GST) and next renewal month. Tap a row to open
  that card. **Refresh** (top right) reads new emails; **Log out** removes everything from this browser.
- **Monthly** — the bill each card has due in one month (amount and due date come from Gmail). Toggle **paid** to
  correct it by hand; ‹ › browse earlier months.
- **Cards** — one card at a time: available limit, total limit, outstanding, billed, unbilled, next statement and
  annual fee. ← / → keys switch cards; `#cards/<card-id>` links straight to one.

On phones (≤760px) the app switches to a one-page-at-a-time layout with an icon-only bottom tab bar; every page
fits the screen without scrolling. Home shows a compact table (card image · Outstanding · Used · Fee, renewal
month under the fee), in four equal columns. Monthly and Cards are sideways swipe carousels with the same panel
design — one card per screen, dots below that show the position and can be tapped. On desktop (≥1100×560) each
page fits one screen exactly.

Billed = unpaid statement amounts (any month). Unbilled = spending since the last statement.

## Refresh

**Refresh** reads the connected account's email. Google's sign-in lasts about an hour; after that, Refresh quietly
re-confirms the same account (a popup may flash). Each Refresh:

1. Brings the setup up to date with Drive (changes made on another device), then reads the last 3 months of
   emails from the banks' domains only. Emails already read on this device are skipped.
2. Uses an email only if it's from a bank's sender domain (`senders` in `cards.js`, subdomains included) **and**
   Gmail's own check confirms it (DKIM or DMARC pass for that domain), so anyone emailing you a fake "payment
   received" or statement is ignored (Refresh shows how many failed the check). Bank emails auto-forwarded by a Gmail
   filter keep their signature and still pass; manually forwarded ones don't.
3. Sorts them into transaction alerts, refunds/reversals, payment confirmations and statements. OTPs, declined
   transactions, payment reminders, offers and debit card / bank account alerts are ignored.
4. Statements: opens the attached PDF with the card's password pattern from `cards.js`, built from your setup
   details; failing that, the password the email describes, then common Indian bank patterns. The total due (the
   minimum due is ignored), statement date, due date, credit limit and card's last 4 digits are found by their
   labels, preferring the first page. Statements without readable labels fall back to their layout: the statement
   period for the statement date, the first page-1 date 10–40 days later for the due date, and available limit +
   total due for the credit limit. Dates printed without a year get it from the statement date. With no readable
   PDF, the same values are looked for in the email itself. Refresh shows how many statements couldn't be opened.
5. Works out, per card:
   - **Bills** — each statement's total, shown in the month it's due. With no statement for a closed cycle, the
     bill is estimated as that cycle's transactions minus refunds (marked "estimated"). A statement found later
     replaces the estimate.
   - **Paid** — payments after a statement (until the next one) pay it; a partial payment shows "₹X left". An
     unpaid bill followed by a newer statement counts as carried into that statement. A **Paid** toggled by hand
     wins until a later Refresh changes that bill.
   - **Unbilled** — transactions minus refunds since the last statement.
   - **Card details** — credit limit, statement day, days to pay and the last 4 digits (shown next to the bank)
     from the newest statement that shows them, saved with the setup in Drive and updated by every Refresh.
     Annual fee and renewal month come from setup.
   - **Stale cards** — if a tracked card has had no statement for over 45 days, Refresh asks whether it's closed:
     yes removes it from the setup, no keeps its last data marked "stale" (and doesn't ask again until a newer
     statement arrives).

## Where data lives

- **Setup** (tracked cards, annual fee and renewal month, what statements show, your name / date of birth /
  mobile and card digits a statement password needs) and **Paid** toggles — this browser and a hidden app-only file in the connected
  account's Google Drive. Paid toggles reach Drive with the next Refresh.
- **Email results** (transactions, statements) — this browser only; Refresh rebuilds them from Gmail.
- **Google sign-in** — memory only (gone when the page closes).

**Log out** revokes the app's access to your Google account (Google may flash its popup first) and deletes
everything it stored in this browser; it also offers to delete the setup from Drive. Saved balances show without
signing in until you log out, so log out before leaving a shared computer.

## Security

- The app is static code that talks only to Google; nothing is sent anywhere else. Email text and PDF text are
  only ever shown as plain text, and pdf.js runs with scripting disabled.
- Browsers keep storage (and Google trusts sign-ins) per site, not per path. Hosted at
  `vishalkumarprasad.com/cc-tracker/`, any other page on `vishalkumarprasad.com` could in principle read this app's
  data or ask Google for a Gmail token. Host it on its own subdomain instead (e.g. `cc.vishalkumarprasad.com`: a
  repo with a `CNAME` file for GitHub Pages, plus a CNAME DNS record in Cloudflare), make that the only
  **Authorized JavaScript origin** of the OAuth client, and keep `http://localhost:8080` only while developing.
- Add security headers with a Cloudflare **Response Header Transform Rule** for the app's host:
  `Content-Security-Policy: default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client;
  connect-src 'self' https://gmail.googleapis.com https://www.googleapis.com https://accounts.google.com;
  frame-src https://accounts.google.com; img-src 'self' data:; style-src 'self' 'unsafe-inline'
  https://accounts.google.com/gsi/style; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`,
  `Strict-Transport-Security: max-age=31536000` and `Referrer-Policy: no-referrer`; set SSL to **Full (strict)**.
- Protect the GitHub and Cloudflare accounts with 2FA (ideally a passkey): whoever controls them controls the code
  that runs with your Gmail access.
- Connect a Google account that only receives bank emails (e.g. forwarded by Gmail filters), so even a leaked token
  only exposes those.

## Google Cloud setup (one time, ~10 min)

1. [console.cloud.google.com](https://console.cloud.google.com) → create a project (e.g. "VKP CC Tracker").
2. **APIs & Services → Library** → enable **Gmail API** and **Google Drive API**.
3. **Google Auth Platform → Get started**: app name, your email, Audience **External**.
   Under **Audience → Test users**, add the Google account you'll connect.
4. **Data Access → Add or remove scopes** → add `.../auth/gmail.readonly` and `.../auth/drive.appdata`.
5. **Clients → Create client → Web application**. Under **Authorized JavaScript origins** add where the app is
   served from, e.g. `https://vishalkumarprasad.com` and `http://localhost:8080` (no redirect URIs needed).
6. Paste the Client ID into `config.js` → `googleClientId`.

## Cards (`cards.js`)

`CARDS` lists the cards the app knows, with fixed facts only; setup offers the ones whose emails it finds. To add
a card, add an entry and its picture in `images/` (PNG with transparent rounded corners looks best); to remove one,
delete its entry. Each entry has `id` (stable key for saved data), `bank` and `name`, `image`, `accent`, `holder`
(where the cardholder text `CARD_HOLDER`, "V K P", sits on the picture), `senders` (the bank's email domains —
only emails Gmail confirms come from one of them are used) and `password`: how its statement PDF password is
built, e.g. `"NAME4+DDMM"` (parts: `NAME4` / `name4` first 4 letters of the name in capitals / lowercase, `DDMM` /
`DDMMYY` / `DDMMYYYY` date of birth, `CARD6` / `CARD4` last card digits, `MOBILE4` / `MOBILE10`; several patterns
are tried in order). Everything personal — fee, renewal month, limit, statement day — lives in the Drive setup.

The fonts (Source Code Pro, Iceland) are bundled in `fonts/` (SIL OFL 1.1); icons are Ant Design outlined (MIT,
`ICONS-LICENSE.txt`) in `icons.js`; pdf.js is bundled in `vendor/pdfjs/` (Apache-2.0) and loaded only when a
statement is opened. Nothing is loaded from the internet except Google sign-in and the Gmail / Drive APIs.

## Publishing updates

The site sits behind Cloudflare, which caches CSS/JS for up to 4 hours. So updates show up immediately, add a
Cloudflare Cache Rule for this path: **Caching → Cache Rules → Create rule** — *URI Path starts with* `/cc-tracker/`
→ **Bypass cache**, and **Browser TTL → Respect origin** (GitHub Pages sends 10 minutes). Otherwise use
**Caching → Purge Cache** after uploading, or hard-refresh (Cmd + Shift + R).
