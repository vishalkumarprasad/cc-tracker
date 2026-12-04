# VKP's CC Tracker

A credit card due tracker that fills itself in from your bank emails in Gmail. No server, no dependencies to
install — it runs in the browser and talks only to Google.

## Getting started

Open the app over `http(s)://` (to try locally: `python3 -m http.server 8080` in this folder, then open
http://localhost:8080). The first time, the app is greyed out behind one button, **Connect Google**:

1. **Connect** — Google's account chooser, then one consent screen with two permissions: read your email
   (`gmail.readonly`) and the app's own hidden Drive folder (`drive.appdata` — it can't see anything else in Drive).
   Use the account that receives your credit card emails; it can be a separate, bank-only account.
2. **Setup** — if that account already has a saved setup, it's restored and you go straight to the app. Otherwise
   the app scans the last 3 months of Gmail and lists the credit cards it found (by bank and last 4 digits, from
   alerts and statements). Tick the ones to track, or **Add a card** that wasn't found. For each card fill in what
   emails can't tell: card name, last digits (4–6; HSBC-style passwords need 6), annual fee (before GST), GST %,
   renewal month, and optionally the credit limit, statement day and PDF password. Known cards (`CARD_PRESETS` in
   `cards.js`) fill these in from their name. The statement day is required for a card with no statements in Gmail.
   Then your name on card, date of birth and mobile — used to open password-protected statements.
3. **Save & refresh** — the setup is saved in this browser and in a hidden file in that account's Drive, the app
   shows just the cards you chose, and a Refresh runs.

The Google sign-in is kept in memory only, so every visit starts greyed out with **Continue as you@gmail.com** — one
click, a quick Google popup without the consent screen — and then a Refresh. On another device (or after clearing
the browser) just Connect again: the setup comes back from Drive and Refresh rebuilds the rest from Gmail. **⚙** on
Home reopens the setup to change cards or details, scan again, switch account or disconnect.

## Use

The look follows vishalkumarprasad.com: a slate background, the same blurred three-icon nav bar (Home · Monthly ·
Cards), frosted panels that lift on hover, Source Code Pro throughout and Iceland (the portfolio's name font) for
the app title. The three pages are stacked full-screen sections: scrolling or swiping snaps from one to the next,
and the nav icons jump straight to a page. Pages:

- **Home** — total outstanding split into billed and unbilled, then one table (highest outstanding first) with each
  card's outstanding, utilisation of its limit, annual fee (incl. GST) and next renewal month. Tap a row to open
  that card. **Refresh** (top right) reads new emails.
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
2. Uses an email only if it's from a bank's sender domain (`BANKS` in `cards.js`, subdomains included) **and**
   Gmail's own check confirms it (DKIM or DMARC pass for that domain), so anyone emailing you a fake "payment
   received" or statement is ignored (Refresh shows how many failed the check). Bank emails auto-forwarded by a Gmail
   filter keep their signature and still pass; manually forwarded ones don't. With several cards from one bank, the
   last digits decide.
3. Sorts them into transaction alerts, refunds/reversals, payment confirmations and statements. OTPs, declined
   transactions, payment reminders, offers and debit card / bank account alerts are ignored.
4. Statements: opens the attached PDF with the password the email describes (e.g. "first four letters of your name
   in capitals followed by your date of birth in DDMM format"), built from your setup details. If the hint can't be
   understood, common Indian bank patterns are tried, then the card's PDF password from setup. The total due,
   minimum due, statement date, due date and credit limit are found by their labels; with no readable PDF, the
   same values are looked for in the email itself. Statements that still can't be opened are listed in setup
   (⚙ shows a dot), with the bank's password hint.
5. Works out, per card:
   - **Bills** — each statement's total, shown in the month it's due. With no statement for a closed cycle, the
     bill is estimated as that cycle's transactions minus refunds (marked "estimated"). A statement found later
     replaces the estimate.
   - **Paid** — payments after a statement (until the next one) pay it; a partial payment shows "₹X left". An
     unpaid bill followed by a newer statement counts as carried into that statement. A **Paid** toggled by hand
     wins until a later Refresh changes that bill.
   - **Unbilled** — transactions minus refunds since the last statement.
   - **Card details** — credit limit, statement day and days to pay from the newest statement that shows them
     (Cards shows "From statement of …" under the limit); the setup values are used until then. Annual fee and
     renewal month always come from setup.

## Where data lives

- **Setup** (cards, their details, your name / date of birth / mobile, PDF passwords) and **Paid** toggles — this
  browser and a hidden app-only file in the connected account's Google Drive.
- **Email results** (transactions, statements) — this browser only; Refresh rebuilds them from Gmail.
- **Google sign-in** — memory only (gone when the page closes).

**Disconnect** (⚙) signs out, revokes the app's access to your Google account and deletes everything it stored in
this browser; it also offers to delete the setup from Drive. Use it before leaving a shared computer.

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

## Banks and known cards (`cards.js`)

- `BANKS` — issuers the app recognises: `name`, `senders` (email domains), `accent` and `dueDays` (usual days from
  statement to due date, used until a statement shows the real one). Add a bank (or a domain) here if its emails
  aren't recognised.
- `CARD_PRESETS` — known cards with a picture in `images/` (PNG with transparent rounded corners looks best), the
  cardholder text position (`holder: { x | right, y, color }` for `CARD_HOLDER`, "V K P") and default fee, renewal
  month, limit and statement day for setup. Cards without a preset get a plain generated picture.

The fonts (Source Code Pro, Iceland) are bundled in `fonts/` (SIL OFL 1.1); icons are Ant Design outlined (MIT,
`ICONS-LICENSE.txt`) in `icons.js`; pdf.js is bundled in `vendor/pdfjs/` (Apache-2.0) and loaded only when a
statement is opened. Nothing is loaded from the internet except Google sign-in and the Gmail / Drive APIs.

## Publishing updates

The site sits behind Cloudflare, which caches CSS/JS for up to 4 hours. So updates show up immediately, add a
Cloudflare Cache Rule for this path: **Caching → Cache Rules → Create rule** — *URI Path starts with* `/cc-tracker/`
→ **Bypass cache**, and **Browser TTL → Respect origin** (GitHub Pages sends 10 minutes). Otherwise use
**Caching → Purge Cache** after uploading, or hard-refresh (Cmd + Shift + R).
