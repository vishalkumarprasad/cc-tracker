# VKP's CC Tracker

A local, offline-first credit card due tracker that can fill itself in from your bank emails in Gmail. No server, no
dependencies to install.

## Use

Open `index.html` in any browser. The look follows vishalkumarprasad.com: a slate background, the same blurred
three-icon nav bar (Home · Monthly · Cards), frosted panels that lift on hover, Source Code Pro throughout and Iceland (the portfolio's name font) for the app title.
The three pages are stacked full-screen sections: scrolling or swiping snaps from one to the next, and the nav
icons jump straight to a page. Pages:

- **Home** — total outstanding split into billed and unbilled, then one table (highest outstanding first) with each card's outstanding,
  utilisation of its limit, annual fee (incl. GST) and next renewal month. Tap a row to open that card.
- **Monthly** — the five cards for one month. Tap the pencil to edit amount/due date, then ✓ (or Enter) to save;
  ✕ (or Esc) cancels. Toggle **paid** directly. Each new month starts empty; ‹ › browse earlier months.
- **Cards** — one card at a time: available limit, total limit, outstanding, billed, unbilled, next statement and
  annual fee. ← / → keys switch cards; `#cards/<card-id>` links straight to one. Cards are titled `bank` + `name` from `cards.js` (e.g. "Axis Atlas").

On phones (≤760px) the app switches to a one-page-at-a-time layout with an icon-only bottom tab bar; every page
fits the screen without scrolling. Home shows a compact table (card image · Outstanding · Used · Fee, renewal
month under the fee), in four equal columns. Monthly and Cards are sideways swipe carousels with the same panel
design — one card per screen, dots below that show the position and can be tapped. Monthly shows a large card
image on top; Cards (titled "Card details") shows a medium image with the card name beside it.

Billed = unpaid amounts that have a due date (any month). Unbilled = unpaid amounts with no due date yet.
Everything is saved in the browser's `localStorage`, so the app always works offline. There is no cloud copy:
Gmail is the source of truth, so after clearing the browser (or on another device) Connect Gmail + Refresh
rebuilds the last 3 months. Manual edits and unlock details exist only in the browser they were made in.

## Gmail Refresh (optional)

The **Refresh** button on Home fills everything in from a Gmail account that receives the bank emails (it can be
a separate, bank-only account).

First press **Connect Gmail**: Google shows its account chooser, then asks to let the app read your email
(read-only, scope `gmail.readonly`). Allow it and the header shows "Connected as …". Nothing is read until you
press **Refresh**. Google's sign-in lasts about an hour; after that, Refresh quietly re-confirms the same account
(a popup may flash) before reading. **Switch account** / **Disconnect** are under the 🔒 button; switching starts
the refreshed data over for the new account.

Each Refresh:

1. Reads the last 3 months of emails from the connected account. Emails already read on this device are skipped.
2. Matches each email to a card by sender domain (`senders` in `cards.js`, subdomains included), else by a sender
   address mentioned in a forwarded email, else by the bank's name in the subject.
3. Sorts them into transaction alerts, refunds/reversals, payment confirmations and statements. OTPs, declined
   transactions, payment reminders and offers are ignored.
4. Statements: opens the attached PDF with the password the email describes (e.g. "first four letters of your name
   in capitals followed by your date of birth in DDMM format"), built from the details under the 🔒 button. If
   the hint can't be understood, common Indian bank patterns are tried, then the password typed for that card. The
   total due, minimum due, statement date and due date are found by their labels. If there is no readable PDF,
   the same values are looked for in the email itself.
5. Calculates and saves, per card:
   - **Bills** — each statement's total, shown in the month it's due. With no statement for a closed cycle, the
     bill is estimated as that cycle's transactions minus refunds (marked "estimated"; due `dueDays` after
     `statementDay`). A statement found later replaces the estimate.
   - **Paid** — payments after a statement (until the next one) pay it; a partial payment shows "₹X left". An
     unpaid bill followed by a newer statement counts as carried into that statement.
   - **Unbilled** — transactions minus refunds since the last statement.

Monthly tiles show where an amount came from ("from statement" / "estimated"). You can still edit or toggle paid
by hand: a manual change wins until a later Refresh changes that bill. Manual amounts without a due date are left
out once a Refresh has run (unless edited after it), since Refresh covers unbilled spending.

The 🔒 button holds your name on card, date of birth, mobile, PAN, each card's last 4–6 digits (also used to tell
two cards of the same bank apart) and optional per-card PDF passwords. These — and the Gmail sign-in — stay in this
browser's `localStorage` only. It also lists statements whose PDF couldn't be opened, with the bank's password hint.

One-time Google Cloud setup (~10 min). With no client ID configured the app makes no network requests at all.

1. [console.cloud.google.com](https://console.cloud.google.com) → create a project (e.g. "VKP CC Tracker").
2. **APIs & Services → Library** → enable **Gmail API**.
3. **Google Auth Platform → Get started**: app name, your email, Audience **External**.
   Under **Audience → Test users**, add the bank Gmail address.
4. **Data Access → Add or remove scopes** → add `.../auth/gmail.readonly`.
5. **Clients → Create client → Web application**. Under **Authorized JavaScript origins** add where the app is
   served from, e.g. `https://vishalkumarprasad.com` and `http://localhost:8080` (no redirect URIs needed).
6. Paste the Client ID into `config.js` → `googleClientId`.

Refresh needs the app opened over `http(s)://` (not as a `file://`). To try locally:
`python3 -m http.server 8080` in this folder, then open http://localhost:8080. Statement PDFs are read with
pdf.js, bundled in `vendor/pdfjs/` (Apache-2.0) and loaded only when a statement is opened. Check each card's
`senders` and `dueDays` in `cards.js` against your actual emails.

On desktop (≥1100×560) each page fits one screen exactly. The fonts (Source Code Pro, Iceland) are bundled in `fonts/` (SIL OFL 1.1); icons are Ant Design outlined (MIT, `ICONS-LICENSE.txt`) in `icons.js`. pdf.js is bundled in `vendor/pdfjs/` (Apache-2.0). Nothing is loaded from the internet except Google sign-in and the Gmail API when Gmail is connected.

## Add / remove cards

Cards can only be changed in code:

1. Put the card image in `images/` (PNG with transparent rounded corners looks best).
2. Add or remove an entry in `cards.js`. Keep each `id` unique and stable — it's the key for saved data.
3. Optional `holder: { x | right, y, color }` positions the cardholder text (`CARD_HOLDER`, "V K P") on that card's image.
4. Card details: `limit` (₹), `annualFee` (₹ before tax; `0` = lifetime free), `feeTax` (%, e.g. 18 for GST),
   `feeMonth` (renewal month 1–12; rolls to next year once that month has passed), `statementDay` (1–31) and
   `dueDays` (statement → due date, used when a due date can't be read).
   Available limit = limit − (billed + unbilled).
5. For Gmail Refresh: `senders`, the email domains the bank writes from (e.g. `["axisbank.com", "axis.bank.in"]`).

## Publishing updates

The site sits behind Cloudflare, which caches CSS/JS for up to 4 hours. So updates show up immediately, add a
Cloudflare Cache Rule for this path: **Caching → Cache Rules → Create rule** — *URI Path starts with* `/cc-tracker/`
→ **Bypass cache**, and **Browser TTL → Respect origin** (GitHub Pages sends 10 minutes). Otherwise use
**Caching → Purge Cache** after uploading, or hard-refresh (Cmd + Shift + R).
