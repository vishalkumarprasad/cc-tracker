/*
 * Gmail auto-fill for VKP's CC Tracker. Runs only when Refresh is pressed.
 *
 * Connect: Google's account chooser + consent for read-only Gmail and the app's hidden Drive folder.
 * Refresh: reads the last 3 months of that account's emails and turns them into records:
 *   txns        transaction alerts (debit), refunds/reversals (credit) and payment confirmations (payment)
 *   statements  statement emails: values come from the password-protected PDF (pdf.js, bundled in vendor/pdfjs),
 *               or from the email body when there's no readable PDF
 * compute() works out each card's bills (statement totals, or the sum of a closed cycle's transactions when
 * no statement was found), whether they're paid (from payments) and the unbilled amount (transactions since the
 * last statement).
 *
 * Connecting also grants access to a hidden app-only Drive folder, where settings.js keeps your setup.
 */
(function () {
  "use strict";

  const CLIENT_ID = ((window.CC_CONFIG || {}).googleClientId || "").trim();
  const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
  // The hidden app-only Drive folder, where settings.js keeps your setup.
  const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
  const SCOPE = GMAIL_SCOPE + " " + DRIVE_SCOPE;
  const API = "https://gmail.googleapis.com/gmail/v1/users/me";
  const GIS_SRC = "https://accounts.google.com/gsi/client";
  // Older versions kept the token in localStorage; it now lives in memory only (removed on load).
  localStorage.removeItem("vkp-cc-tracker:gmail-token");
  const ACCOUNT_KEY = "vkp-cc-tracker:gmail-account";
  const SEEN_KEY = "vkp-cc-tracker:gmail-seen";
  const LOCKED_KEY = "vkp-cc-tracker:gmail-locked";
  // Bump when parsing changes so already-read emails are read again.
  const PARSER_VERSION = 5;
  const LOOKBACK_MONTHS = 3;
  const KEEP_DAYS = 400;
  const DAY_MS = 86400000;

  /* ---------- Dates ---------- */

  const pad = (n) => String(n).padStart(2, "0");
  const isoDay = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());

  function dayOf(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(iso, n) {
    const d = dayOf(iso);
    d.setDate(d.getDate() + n);
    return isoDay(d);
  }

  function diffDays(a, b) {
    return Math.round((dayOf(a) - dayOf(b)) / DAY_MS);
  }

  function todayIso() {
    return isoDay(new Date());
  }

  // Statement day `day` in the given month; days past the month's end fall on its last day.
  function statementOn(year, month, day) {
    return isoDay(new Date(year, month, Math.min(day, new Date(year, month + 1, 0).getDate())));
  }

  /* ---------- Text helpers ---------- */

  const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const MON = "(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?";

  function wordNum(w) {
    return /^\d+$/.test(w) ? Number(w) : NUM_WORDS[String(w).toLowerCase()] || null;
  }

  function flat(s) {
    return String(s || "")
      .replace(/[\u00a0\u2007\u202f\u200b]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const toNumber = (s) => Number(String(s).replace(/,/g, ""));
  const round2 = (n) => Math.round(n * 100) / 100;

  /* ---------- Email classification ---------- */

  const CURRENCY_AMOUNT = /(?:INR|Rs\.?|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;

  // First currency amount that isn't a limit/balance figure ("Available limit: INR 1,00,000").
  function firstAmount(text) {
    for (const m of text.matchAll(CURRENCY_AMOUNT)) {
      const before = text.slice(Math.max(0, m.index - 35), m.index);
      if (/(avail|limit|balance|\bbal\b|outstanding)/i.test(before)) continue;
      const v = toNumber(m[1]);
      if (v > 0) return round2(v);
    }
    return null;
  }

  // Last 4 card digits as printed in alerts: "XX1234", "**** 1234", "ending 1234", "card no. XXXX1234".
  function lastDigits(text) {
    const strong = /(?:[xX*]{2,}|ending(?:\s+(?:with|in))?)\s*[:\-]?\s*[xX*]*\s*(\d{4})\b/i.exec(text);
    if (strong) return strong[1];
    const weak = /card\s+(?:no\.?|number)\s*[:\-]?\s*[xX*]*\s*(\d{4})\b/i.exec(text);
    return weak ? weak[1] : "";
  }

  const RE_PAYMENT =
    /(payment\s+(?:of\s+)?(?:(?:INR|Rs\.?|₹)\s*[\d,]+(?:\.\d+)?\s+)?(?:has\s+been\s+|was\s+|is\s+)?(?:successfully\s+)?(?:received|credited|processed|realised|realized|successful|posted)|received\s+(?:your\s+|a\s+)?(?:credit\s+card\s+)?payment|thank\s+you\s+for\s+(?:your\s+|the\s+)?(?:credit\s+card\s+)?payment|payment\s+received|payment\s+confirmation)/i;
  const RE_REMINDER =
    /(payment\s+(?:is\s+)?due|due\s+(?:on|date|by)|reminder|overdue|pay\s+now|make\s+(?:the\s+|your\s+)?payment|minimum\s+amount)/i;
  const RE_REFUND = /(refund|reversal|reversed|cash\s*back|charge\s*back)/i;
  // Banks also confirm card payments as "INR X has been credited to your card"; without refund wording it's a payment.
  const RE_CREDITED = /(has\s+been\s+credited|credited\s+(?:to|in|into|with)\s|credit\s+of\s+(?:INR|Rs\.?|₹))/i;
  const RE_DEBIT =
    /(spent|debited|used\s+(?:for|at|to)|transaction\s+(?:of|for|at|on)|txn\s+(?:of|for|at|on)|charged|purchase\s+(?:of|at)|has\s+been\s+used|made\s+a\s+(?:purchase|transaction))/i;
  const RE_OTP = /(\b\d{4,8}\b[^.]{0,30}\bOTP\b|\bOTP\b\s+(?:is|for)\b)/i;
  const RE_FAILED = /\b(declined|unsuccessful|was\s+not\s+successful|could\s+not\s+be\s+(?:processed|completed)|has\s+failed)\b/i;
  const RE_NOT_CREDIT_CARD = /(\bdebit\s+card\b|\b(?:a\/c|account)\s+(?:no\.?\s*)?[xX*]+\d+)/i;

  /*
   * Returns { kind: "statement" } | { kind: "debit" | "credit" | "payment", amount, last4 } | null.
   * Only the subject and the start of the body are used, so footers ("never share your OTP") don't interfere.
   */
  function classify(subject, body) {
    if (/statement/i.test(subject) && (/card/i.test(subject) || !/(mini|account|savings|a\/c)\s+statement/i.test(subject))) {
      return { kind: "statement" };
    }
    const head = flat(subject + " . " + body).slice(0, 700);
    if (/\bOTP\b/i.test(subject) || RE_OTP.test(head) || RE_FAILED.test(head)) return null;
    if (!/\b(card|credit)\b/i.test(head)) return null;
    // Debit card and bank account alerts from the same bank.
    if (RE_NOT_CREDIT_CARD.test(head) && !/credit\s+card/i.test(head)) return null;
    const amount = firstAmount(head);
    if (!amount) return null;
    const pay = RE_PAYMENT.exec(head);
    const rem = RE_REMINDER.exec(head);
    if (pay && (!rem || pay.index < rem.index)) return { kind: "payment", amount, last4: lastDigits(head) };
    if (rem) return null;
    // Otherwise the wording that comes first decides, so offers further down ("get 5% cashback") don't count.
    const hits = [
      ["credit", RE_REFUND.exec(head)],
      ["payment", RE_CREDITED.exec(head)],
      ["debit", RE_DEBIT.exec(head)],
    ].filter(([, m]) => m);
    if (!hits.length) return null;
    hits.sort((a, b) => a[1].index - b[1].index);
    return { kind: hits[0][0], amount, last4: lastDigits(head) };
  }

  const domainOf = (from) => (((/<([^>]+)>/.exec(from) || [])[1] || from || "").trim().toLowerCase().split("@")[1] || "");
  const inDomains = (domain, list) => !!domain && list.some((s) => domain === s || domain.endsWith("." + s));

  /*
   * Gmail's own check (its Authentication-Results header) says the email really comes from one of these domains:
   * DKIM passed for it, or DMARC passed with it as the From domain. A From address alone can be faked by anyone.
   * Bank emails auto-forwarded by a Gmail filter keep their DKIM signature, so they still pass.
   */
  function verifiedFrom(auth, domains) {
    for (const line of auth || []) {
      if (!/^\s*mx\.google\.com\b/i.test(line)) continue;
      for (const m of line.matchAll(/\bdkim=pass\b[^;]*?\bheader\.(?:i=@?|d=)([a-z0-9.-]+)/gi)) if (inDomains(m[1].toLowerCase(), domains)) return true;
      for (const m of line.matchAll(/\bdmarc=pass\b[^;]*?\bheader\.from=([a-z0-9.-]+)/gi)) if (inDomains(m[1].toLowerCase(), domains)) return true;
    }
    return false;
  }

  // Banks (or cards, which carry their bank's senders) a verified email comes from; [] if the sender doesn't check out.
  function fromBank(from, auth, items) {
    const domain = domainOf(from);
    return items.filter((c) => inDomains(domain, c.senders || []) && verifiedFrom(auth, c.senders || []));
  }

  // Which tracked card a verified bank email is about. With several cards from one bank, the last digits decide.
  function cardFor(from, auth, text, cards, unlock) {
    const list = fromBank(from, auth, cards);
    const digits = lastDigits(text);
    if (digits) {
      const known = list.filter((c) => ((unlock.cards || {})[c.id] || {}).digits);
      const match = known.filter((c) => unlock.cards[c.id].digits.endsWith(digits));
      if (match.length) return match[0];
      // A different card (or account) of the same bank.
      if (known.length === list.length && list.length) return null;
    }
    return list.length === 1 ? list[0] : null;
  }

  /* ---------- Statement PDF passwords ---------- */

  // The sentence(s) of a statement email that explain the PDF password.
  function passwordHint(body) {
    const text = flat(body);
    const sentences = text.split(/(?<=[.!?])\s+/);
    const i = sentences.findIndex((s) => /pass\s*word/i.test(s));
    return i < 0 ? "" : sentences.slice(i, i + 3).join(" ").slice(0, 500);
  }

  /*
   * Turns a hint like "first four letters of your name in CAPITALS followed by your date of birth in DDMM format"
   * into ordered parts: [{ type: "name", n: 4, case: "upper" }, { type: "dob", formats: ["DDMM"] }].
   */
  function parseHint(hint) {
    const parts = [];
    const add = (type, index, extra) => {
      if (index >= 0 && !parts.some((p) => p.type === type)) parts.push(Object.assign({ type, index }, extra));
    };
    let m = /(?:first|1st|initial)\s+(\w+)\s+(?:letters|characters|alphabets|chars)\s+of\s+(?:your\s+|the\s+)?(?:card\s*holder'?s?\s+|customer'?s?\s+|primary\s+)?(?:first\s+)?name/i.exec(hint);
    if (m && wordNum(m[1])) {
      const near = hint.slice(m.index, m.index + m[0].length + 60);
      const kase = /(capital|upper\s*-?\s*case|caps|block\s+letters)/i.test(near) ? "upper" : /(small|lower\s*-?\s*case)/i.test(near) ? "lower" : "any";
      add("name", m.index, { n: wordNum(m[1]), case: kase });
    }
    m = /(date\s+of\s+birth|birth\s*date|\bd\.?o\.?b\b)/i.exec(hint);
    if (m) {
      const near = hint.slice(m.index, m.index + m[0].length + 50).replace(/[^A-Za-z]/g, "").toUpperCase();
      const fmt = /DDMMYYYY/.test(near) ? "DDMMYYYY" : /DDMMYY/.test(near) ? "DDMMYY" : /DDMM/.test(near) ? "DDMM" : /MMDD/.test(near) ? "MMDD" : null;
      add("dob", m.index, { formats: fmt ? [fmt] : ["DDMM", "DDMMYY", "DDMMYYYY"] });
    }
    m = /last\s+(\w+)\s+digits\s+of\s+(?:your\s+|the\s+)?(?:credit\s+)?card/i.exec(hint);
    if (m && wordNum(m[1])) add("card", m.index, { n: wordNum(m[1]) });
    m = /last\s+(\w+)\s+digits\s+of\s+(?:your\s+|the\s+)?(?:registered\s+)?mobile/i.exec(hint);
    if (m && wordNum(m[1])) add("mobile", m.index, { n: wordNum(m[1]) });
    else if ((m = /(?:registered\s+)?mobile\s+number/i.exec(hint))) add("mobile", m.index, { n: 10 });
    return parts.sort((a, b) => a.index - b.index);
  }

  function dobParts(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return null;
    return { DDMM: m[3] + m[2], DDMMYY: m[3] + m[2] + m[1].slice(2), DDMMYYYY: m[3] + m[2] + m[1], MMDD: m[2] + m[3] };
  }

  // Every value a hint part can stand for, given the saved unlock details.
  function expand(part, card, unlock) {
    const first = String(unlock.name || "").replace(/[^A-Za-z ]/g, " ").trim().split(/\s+/)[0] || "";
    const dob = dobParts(unlock.dob);
    const digits = String(((unlock.cards || {})[card.id] || {}).digits || "").replace(/\D/g, "");
    const mobile = String(unlock.mobile || "").replace(/\D/g, "");
    switch (part.type) {
      case "name": {
        if (!first) return [];
        const s = (first.length >= part.n ? first : String(unlock.name).replace(/[^A-Za-z]/g, "")).slice(0, part.n);
        const up = s.toUpperCase();
        const low = s.toLowerCase();
        const title = up.charAt(0) + low.slice(1);
        return part.case === "upper" ? [up] : part.case === "lower" ? [low] : [up, low, title];
      }
      case "dob":
        return dob ? part.formats.map((f) => dob[f]) : [];
      case "card":
        return digits.length >= part.n ? [digits.slice(-part.n)] : [];
      case "mobile":
        return mobile.length >= part.n ? [mobile.slice(-part.n)] : [];
      default:
        return [];
    }
  }

  function combine(parts, card, unlock) {
    let out = [""];
    for (const part of parts) {
      const values = expand(part, card, unlock);
      if (!values.length) return [];
      out = out.flatMap((prefix) => values.map((v) => prefix + v));
    }
    return out.filter(Boolean);
  }

  // Common Indian card statement password patterns, tried when the hint can't be understood.
  const COMMON = [
    [{ type: "name", n: 4, case: "upper" }, { type: "dob", formats: ["DDMM"] }],
    [{ type: "name", n: 4, case: "lower" }, { type: "dob", formats: ["DDMM"] }],
    [{ type: "name", n: 4, case: "any" }, { type: "dob", formats: ["DDMMYY", "DDMMYYYY"] }],
    [{ type: "dob", formats: ["DDMMYY"] }, { type: "card", n: 6 }],
    [{ type: "dob", formats: ["DDMMYY"] }, { type: "card", n: 4 }],
    [{ type: "name", n: 4, case: "any" }, { type: "card", n: 4 }],
    [{ type: "card", n: 4 }, { type: "dob", formats: ["DDMM", "DDMMYY"] }],
    [{ type: "dob", formats: ["DDMM", "DDMMYY", "DDMMYYYY"] }],
    [{ type: "name", n: 4, case: "any" }, { type: "mobile", n: 4 }],
  ];

  /*
   * A card's password pattern from cards.js ("NAME4+DDMM") as parts expand() understands, or null if it has an
   * unknown part. NAME4 = first 4 letters in capitals, name4 = lowercase; DDMM / DDMMYY / DDMMYYYY / MMDD = date
   * of birth; CARD6 = last 6 card digits; MOBILE4 = last 4 mobile digits.
   */
  function patternParts(pattern) {
    const parts = [];
    for (const t of String(pattern).split("+").map((x) => x.trim())) {
      let m;
      if ((m = /^(NAME|name)(\d+)$/.exec(t))) parts.push({ type: "name", n: Number(m[2]), case: m[1] === "NAME" ? "upper" : "lower" });
      else if (/^(DDMM|DDMMYY|DDMMYYYY|MMDD)$/.test(t)) parts.push({ type: "dob", formats: [t] });
      else if ((m = /^CARD(\d+)$/.exec(t))) parts.push({ type: "card", n: Number(m[1]) });
      else if ((m = /^MOBILE(\d+)$/.exec(t))) parts.push({ type: "mobile", n: Number(m[1]) });
      else return null;
    }
    return parts.length ? parts : null;
  }

  // The details a card's password patterns need: [{ type: "name" | "dob" | "mobile" | "card", n }].
  function patternNeeds(card) {
    const needs = new Map();
    for (const p of [].concat(card.password || [])) {
      for (const part of patternParts(p) || []) {
        const cur = needs.get(part.type);
        needs.set(part.type, { type: part.type, n: Math.max(part.n || 0, cur ? cur.n : 0) });
      }
    }
    return [...needs.values()];
  }

  // Passwords to try, best first: one that worked before, the card's patterns (cards.js), the email's hint, then
  // common patterns.
  function passwordCandidates(card, hint, unlock) {
    const own = (unlock.cards || {})[card.id] || {};
    const list = [own.learned];
    for (const p of [].concat(card.password || [])) {
      const parts = patternParts(p);
      if (parts) list.push(...combine(parts, card, unlock));
    }
    const parts = parseHint(hint);
    if (parts.length) list.push(...combine(parts, card, unlock));
    for (const p of COMMON) list.push(...combine(p, card, unlock));
    return [...new Set(list.filter((p) => typeof p === "string" && p))];
  }

  /* ---------- PDF reading (pdf.js) ---------- */

  let pdfjsPromise = null;
  function loadPdfjs() {
    if (!pdfjsPromise) {
      const base = document.baseURI;
      pdfjsPromise = import(new URL("vendor/pdfjs/pdf.min.mjs", base).href).then((m) => {
        m.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", base).href;
        return m;
      });
      pdfjsPromise.catch(() => (pdfjsPromise = null));
    }
    return pdfjsPromise;
  }

  class LockedError extends Error {}

  // Opens a PDF, trying each candidate password in the same loading task. Resolves { doc, password }.
  async function openPdf(bytes, candidates) {
    const pdfjs = await loadPdfjs();
    return new Promise((resolve, reject) => {
      const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, stopAtErrors: false });
      let i = 0;
      let used = "";
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      task.onPassword = (update) => {
        if (i >= candidates.length) {
          fail(new LockedError("No password worked"));
          task.destroy();
          return;
        }
        used = candidates[i++];
        update(used);
      };
      task.promise.then(
        (doc) => {
          settled = true;
          resolve({ doc, task, password: used });
        },
        (err) => {
          task.destroy();
          fail(err && err.name === "PasswordException" ? new LockedError(err.message) : err);
        },
      );
    });
  }

  // Text lines of the first pages with positions, so values can be matched to labels by layout.
  async function pdfLines(doc, maxPages) {
    const raw = [];
    for (let p = 1; p <= Math.min(doc.numPages, maxPages || 3); p++) {
      const page = await doc.getPage(p);
      try {
        const content = await page.getTextContent();
        const items = content.items
          .filter((it) => it.str && it.str.trim())
          .map((it) => ({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || it.str.length * 5 }))
          .sort((a, b) => b.y - a.y || a.x - b.x);
        const lines = [];
        for (const it of items) {
          const line = lines.find((l) => Math.abs(l.y - it.y) <= 3);
          if (line) line.items.push(it);
          else lines.push({ page: p, y: it.y, items: [it] });
        }
        raw.push(...lines);
      } finally {
        page.cleanup();
      }
    }
    return raw.map((l) => buildLine(l.page, l.y, l.items.sort((a, b) => a.x - b.x)));
  }

  function buildLine(page, y, items) {
    let text = "";
    const spans = [];
    let prev = null;
    for (const it of items) {
      // Paise drawn as a separate piece right after the rupees ("469" + ".00") belong to the same number.
      const joined = prev && /\d$/.test(prev.s) && /^[.,]\d/.test(it.s) && it.x - (prev.x + prev.w) < 3;
      if (text && !joined) text += " ";
      prev = it;
      spans.push({ start: text.length, end: text.length + it.s.length, it });
      text += it.s;
    }
    return { page, y, text, spans };
  }

  // Approximate x position of a character in a line.
  function xAt(line, idx) {
    if (!line.spans.length) return 0;
    const sp = line.spans.find((s) => idx >= s.start && idx <= s.end) || line.spans[line.spans.length - 1];
    const frac = sp.end > sp.start ? (idx - sp.start) / (sp.end - sp.start) : 0;
    return sp.it.x + Math.min(1, Math.max(0, frac)) * sp.it.w;
  }

  /* ---------- Statement values (generic labels → nearest value) ---------- */

  // Statement amounts always have paise; the look-arounds keep dates like 15.11.2025 from reading as 15.11.
  const AMOUNT_TOKEN = /(?:(?:INR|Rs\.?|₹|`)\s*)?(?<![\d.\/])(-?(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2})(?![.\/\-]?\d)(?:\s*(Cr|CR|Dr|DR)\b)?/g;
  // Credit limits are often printed without paise ("6,71,000"); grouped or 5+ digits so years don't match.
  const LIMIT_TOKEN = /(?:(?:INR|Rs\.?|₹|`)\s*)?(?<![\d.\/])((?:\d{1,3}(?:,\d{2,3})+|\d{5,})(?:\.\d{2})?)(?![.\/\-]?\d)/g;
  const LOOSE_AMOUNT_TOKEN = /(?:INR|Rs\.?|₹)\s*(-?[0-9][0-9,]*(?:\.\d{1,2})?)(?:\s*(Cr|CR|Dr|DR)\b)?/g;
  const DATE_TOKEN = new RegExp(
    [
      "\\b(\\d{4})-(\\d{2})-(\\d{2})\\b",
      "\\b(\\d{1,2})[/\\-.](\\d{1,2})[/\\-.](\\d{4}|\\d{2})\\b",
      "\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-/,]*" + MON + "[\\s\\-/,']*(\\d{4}|\\d{2})\\b",
      "\\b" + MON + "\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b",
      // No year ("Due on 1 Dec"): completed from the statement date by completeDates().
      "\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+" + MON + "(?![\\s\\-/,']*\\d)",
    ].join("|"),
    "gi",
  );

  function toIso(y, m, d) {
    y = Number(y);
    if (y < 100) y += 2000;
    m = Number(m);
    d = Number(d);
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) return null;
    const date = new Date(y, m - 1, d);
    return date.getMonth() === m - 1 ? isoDay(date) : null;
  }

  function dateFromMatch(g) {
    if (g[1]) return toIso(g[1], g[2], g[3]);
    if (g[4]) return toIso(g[6], g[5], g[4]);
    if (g[7]) return toIso(g[9], MONTHS[g[8].slice(0, 3).toLowerCase()], g[7]);
    if (g[10]) return toIso(g[12], MONTHS[g[10].slice(0, 3).toLowerCase()], g[11]);
    if (g[13]) {
      const m = MONTHS[g[14].slice(0, 3).toLowerCase()];
      const d = Number(g[13]);
      return m && d >= 1 && d <= 31 ? "--" + pad(m) + "-" + pad(d) : null;
    }
    return null;
  }

  // Gives a year to "--MM-DD" dates: the statement date is on or before the email; the due date is after it.
  const partial = (v) => typeof v === "string" && v.startsWith("--");
  function withYear(v, ref, after) {
    const [y] = ref.split("-").map(Number);
    for (const year of after ? [y, y + 1] : [y, y - 1]) {
      const iso = toIso(year, v.slice(2, 4), v.slice(5, 7));
      if (iso && (after ? iso >= ref : iso <= ref)) return iso;
    }
    return null;
  }

  function completeDates(values, refDay) {
    if (partial(values.statementDate)) values.statementDate = withYear(values.statementDate, refDay, false);
    if (partial(values.due)) values.due = withYear(values.due, values.statementDate || refDay, true);
    return values;
  }

  function tokens(text, type, loose) {
    const out = [];
    if (type === "limit") {
      for (const m of text.matchAll(LIMIT_TOKEN)) {
        const v = toNumber(m[1]);
        if (v > 0) out.push({ value: round2(v), start: m.index, end: m.index + m[0].length });
      }
    } else if (type === "amount") {
      for (const m of text.matchAll(loose ? LOOSE_AMOUNT_TOKEN : AMOUNT_TOKEN)) {
        let v = toNumber(m[1]);
        if (!Number.isFinite(v)) continue;
        if (m[2] && /cr/i.test(m[2])) v = -Math.abs(v);
        out.push({ value: round2(v), start: m.index, end: m.index + m[0].length });
      }
    } else {
      for (const m of text.matchAll(DATE_TOKEN)) {
        const v = dateFromMatch(m);
        if (v) out.push({ value: v, start: m.index, end: m.index + m[0].length });
      }
    }
    return out;
  }

  const FIELDS = {
    total: {
      type: "amount",
      labels: [
        /total\s*(?:amount\s*)?dues?\b/i,
        /total\s+payment\s+due/i,
        /(?:total\s+)?amount\s+payable/i,
        /total\s+outstanding/i,
        /closing\s+balance/i,
        /net\s+outstanding\s+balance/i,
        /new\s+balance/i,
        /statement\s+balance/i,
      ],
      skipIfBefore: /min/i,
    },
    due: { type: "date", labels: [/(?:payment\s+)?due\s+date/i, /pay\s+by\s+date/i, /\bdue\s+on\b/i, /due\s+by/i] },
    available: { type: "limit", labels: [/available\s+credit\s+limit/i] },
    limit: {
      type: "limit",
      labels: [/(?:total\s+)?credit\s+limit/i, /card\s+limit/i],
      skipIfBefore: /(avail|cash)/i,
    },
    statementDate: {
      type: "date",
      labels: [/statement\s+(?:generation\s+)?date/i, /date\s+of\s+statement/i, /bill(?:ing)?\s+date/i, /statement\s+dated/i],
    },
  };

  function labelMatches(text, field) {
    const out = [];
    for (const re of field.labels) {
      for (const m of text.matchAll(new RegExp(re.source, "gi"))) {
        if (field.skipIfBefore && field.skipIfBefore.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
        out.push({ index: m.index, end: m.index + m[0].length });
      }
    }
    return out;
  }

  // Layout match: a value to the right on the same line, or in a line just below under the label (table header).
  function findInLines(lines, field) {
    let best = null;
    // Lower is better. The summary is on the first page (later pages hold examples and terms), and a date with its
    // year beats one without.
    const consider = (score, value, page) => {
      score += (page - 1) * 1000 + (partial(value) ? 30 : 0);
      if (!best || score < best.score) best = { score, value, page };
    };
    const cache = new Map();
    const lineTokens = (line) => {
      if (!cache.has(line)) {
        cache.set(
          line,
          tokens(line.text, field.type).map((t) => Object.assign(t, { x0: xAt(line, t.start), x1: xAt(line, t.end) })),
        );
      }
      return cache.get(line);
    };
    for (const L of lines) {
      for (const m of labelMatches(L.text, field)) {
        const lx0 = xAt(L, m.index);
        const lx1 = xAt(L, m.end);
        // A value on the label's own line, to its right, is the strongest match ("Total amount due ₹ 469.00").
        const right = lineTokens(L).find((t) => t.start >= m.end);
        if (right) consider(Math.max(0, right.x0 - lx1) * 0.25, right.value, L.page);
        for (const B of lines) {
          if (B.page !== L.page || B.y >= L.y - 1 || L.y - B.y > 45) continue;
          for (const t of lineTokens(B)) {
            const vc = (t.x0 + t.x1) / 2;
            const lc = (lx0 + lx1) / 2;
            const reach = Math.max(lx1 - lx0, t.x1 - t.x0) / 2 + 25;
            if (Math.abs(vc - lc) > reach) continue;
            consider((L.y - B.y) * 1.5 + Math.abs(vc - lc) * 0.5 + 10, t.value, L.page);
          }
        }
      }
    }
    return best;
  }

  // Reading-order match: the first value within a short distance after the label.
  function findInText(text, field, loose) {
    let best = null;
    for (const m of labelMatches(text, field)) {
      const after = text.slice(m.end, m.end + 160);
      const t = tokens(after, field.type, loose)[0];
      if (t && (!best || t.start < best.start)) best = { start: t.start, value: t.value };
    }
    return best ? best.value : null;
  }

  // The end of the statement period: labelled ("Statement period: 15 Oct to 14 Nov 2026"), or a bare
  // "15 OCT - 14 NOV" near the top of the statement.
  function statementPeriodEnd(text) {
    const labelled = /statement\s+period\s*:?\s*(.{6,24}?)\s*(?:to|-|–)\s*(.{6,24})/i.exec(text);
    const bare = new RegExp("\\b\\d{1,2}\\s+" + MON + "(?:,?\\s+\\d{4})?\\s*(?:-|–|to)\\s*(\\d{1,2}\\s+" + MON + "(?:,?\\s+'?\\d{2,4})?)", "i").exec(text.slice(0, 2000));
    const end = labelled ? labelled[2] : bare ? bare[2] : "";
    const t = tokens(end, "date")[0];
    return t ? t.value : null;
  }

  /*
   * Generic extraction from a statement's text lines (PDF) or plain text (email body): total due (the minimum due
   * is ignored), due date, statement date, credit limit and the card's last 4 digits. refDay (the email's date)
   * gives a year to dates printed without one.
   */
  function extractValues(lines, text, loose, refDay) {
    refDay = refDay || todayIso();
    const found = (f) => (lines ? findInLines(lines, f) : null);
    const onFirstPage = (r) => (r && r.page === 1 ? r.value : null);
    const anywhere = (r, f) => (r ? r.value : findInText(text, f, loose));
    const firstPage = lines ? lines.filter((l) => l.page === 1).map((l) => l.text).join("\n") : text;
    // Card numbers printed with spaced-out characters ("X X X X 4 0 3 3").
    const unspaced = text.replace(/(?<=\b[Xx*\d]) (?=[Xx*\d]\b)/g, "");

    // Labels on the first page win; later pages mostly hold terms and worked examples with their own dates.
    const sd = found(FIELDS.statementDate);
    const values = completeDates({ statementDate: onFirstPage(sd) || statementPeriodEnd(firstPage) || anywhere(sd, FIELDS.statementDate) }, refDay);
    const due = found(FIELDS.due);
    values.due = onFirstPage(due) || dueNear(firstPage, values.statementDate) || anywhere(due, FIELDS.due);
    values.total = anywhere(found(FIELDS.total), FIELDS.total);
    values.limit = anywhere(found(FIELDS.limit), FIELDS.limit);
    // No readable "Credit limit" label: the available limit plus what's due is the limit at statement time.
    if (values.limit === null && values.total !== null) {
      const available = anywhere(found(FIELDS.available), FIELDS.available);
      if (available !== null) values.limit = Math.round((available + values.total) / 1000) * 1000;
    }
    values.last4 = lastDigits(text) || lastDigits(unspaced);
    return completeDates(values, refDay);
  }

  // No readable due-date label: the first date on the first page that falls 10–40 days after the statement date.
  function dueNear(firstPage, statementDate) {
    if (!statementDate) return null;
    for (const t of tokens(firstPage, "date")) {
      if (partial(t.value)) continue;
      const d = diffDays(t.value, statementDate);
      if (d >= 10 && d <= 40) return t.value;
    }
    return null;
  }

  // Picks sensible dates and builds the stored statement record.
  function statementRecord(values, card, emailDay, source, at) {
    let statementDate = values.statementDate;
    if (!statementDate || diffDays(emailDay, statementDate) < -1 || diffDays(emailDay, statementDate) > 25) {
      const sd = Number(card.statementDay);
      statementDate = emailDay;
      if (sd >= 1 && sd <= 31) {
        const e = dayOf(emailDay);
        let s = statementOn(e.getFullYear(), e.getMonth(), sd);
        if (s > emailDay) s = statementOn(e.getFullYear(), e.getMonth() - 1, sd);
        if (diffDays(emailDay, s) <= 10) statementDate = s;
      }
    }
    let dueDate = values.due;
    const dueFound = !!dueDate && diffDays(dueDate, statementDate) >= 1 && diffDays(dueDate, statementDate) <= 40;
    if (!dueFound) dueDate = addDays(statementDate, Number(card.dueDays) || 18);
    return {
      card: card.id,
      statementDate,
      dueDate,
      total: values.total,
      limit: values.limit >= 5000 ? values.limit : null,
      last4: values.last4 || "",
      dueFound,
      source,
      day: emailDay,
      v: PARSER_VERSION,
      at: at || 0,
      parsedAt: Date.now(),
    };
  }

  /* ---------- Bills, paid status and unbilled (pure) ---------- */

  /*
   * auto: { txns, statements, scannedFrom } → { bills: { cardId: [bill] }, unbilled: { cardId: info } }
   * bill: { statementDate, dueDate, amount, remaining, paid, source: pdf | email | txns, updatedAt, count?, rolled? }
   * unbilled: { amount, credit, count, since, hasData }; credit = refunds since the last statement beyond new spends.
   * A bill's updatedAt is when the newest email behind it was sent, so it's the same on every device and when
   * emails are read again; it only moves when a newer email changes the bill (a later Paid toggle keeps priority).
   */
  const sentAt = (r) => Number(r.at) || 0;

  function compute(auto, cards, today) {
    today = today || todayIso();
    const scannedFrom = auto.scannedFrom || today;
    const bills = {};
    const unbilled = {};
    for (const card of cards) {
      const txns = Object.values(auto.txns || {}).filter((t) => t.card === card.id);
      const real = [];
      for (const s of Object.values(auto.statements || {})
        .filter((s) => s.card === card.id && s.total !== null && s.statementDate <= today)
        .sort((a, b) => a.statementDate.localeCompare(b.statementDate) || sentAt(a) - sentAt(b))) {
        // The same statement can arrive twice (resends, reminders); keep the later one.
        const prev = real[real.length - 1];
        if (prev && Math.abs(diffDays(s.statementDate, prev.statementDate)) <= 6) real[real.length - 1] = s;
        else real.push(s);
      }

      // Cycle ends: real statement dates, plus configured statement days where no statement was found.
      const ends = real.map((s) => ({ date: s.statementDate, real: s }));
      const sd = Number(card.statementDay);
      if (sd >= 1 && sd <= 31) {
        const start = dayOf(scannedFrom);
        const t = dayOf(today);
        for (let y = start.getFullYear(), m = start.getMonth() - 1; y < t.getFullYear() || (y === t.getFullYear() && m <= t.getMonth()); m++) {
          if (m > 11) {
            m = 0;
            y++;
          }
          const date = statementOn(y, m, sd);
          if (date > today) break;
          if (!ends.some((e) => Math.abs(diffDays(e.date, date)) <= 6)) ends.push({ date, real: null });
        }
      }
      ends.sort((a, b) => a.date.localeCompare(b.date));

      const sum = (from, to) => {
        let amount = 0;
        let count = 0;
        let at = 0;
        for (const t of txns) {
          if (t.day <= from || (to && t.day > to) || (t.kind !== "debit" && t.kind !== "credit")) continue;
          amount += t.kind === "debit" ? t.amount : -t.amount;
          count++;
          at = Math.max(at, sentAt(t));
        }
        return { amount: round2(amount), count, at };
      };

      const list = [];
      ends.forEach((end, i) => {
        const prevEnd = i > 0 ? ends[i - 1].date : null;
        if (end.real) {
          const s = end.real;
          list.push({ statementDate: s.statementDate, dueDate: s.dueDate, amount: s.total, source: s.source, at: sentAt(s), end });
        } else if (prevEnd && prevEnd >= scannedFrom) {
          const { amount, count, at } = sum(prevEnd, end.date);
          if (amount > 0) {
            list.push({
              statementDate: end.date,
              dueDate: addDays(end.date, Number(card.dueDays) || 18),
              amount,
              source: "txns",
              count,
              at,
              end,
            });
          }
        }
      });

      // Payments after a statement (until the next one) pay that bill. An unpaid bill followed by a real
      // statement is carried into that statement's total, so it isn't counted twice.
      const payments = txns.filter((t) => t.kind === "payment");
      const out = list.map((bill) => {
        const idx = ends.indexOf(bill.end);
        const next = ends[idx + 1] || null;
        let paidAmount = 0;
        let at = bill.at;
        for (const p of payments) {
          if (p.day > bill.statementDate && (!next || p.day <= next.date)) {
            paidAmount += p.amount;
            at = Math.max(at, sentAt(p));
          }
        }
        const remaining = round2(Math.max(0, bill.amount - paidAmount));
        const rolled = remaining > 1 && !!(next && next.real);
        const result = {
          statementDate: bill.statementDate,
          dueDate: bill.dueDate,
          amount: round2(bill.amount),
          remaining: rolled ? 0 : remaining,
          paid: bill.amount <= 0 || remaining <= 1 || rolled,
          source: bill.source,
          updatedAt: at,
        };
        if (bill.count !== undefined) result.count = bill.count;
        if (rolled) result.rolled = true;
        return result;
      });
      bills[card.id] = out;

      const last = ends.length ? ends[ends.length - 1].date : null;
      const open = sum(last || addDays(today, -31), null);
      unbilled[card.id] = {
        amount: Math.max(0, open.amount),
        credit: Math.max(0, -open.amount),
        count: open.count,
        since: last,
        hasData: txns.length > 0 || real.length > 0,
      };
    }
    return { bills, unbilled };
  }

  /* ---------- Local storage helpers ---------- */

  function readJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v && typeof v === "object" ? v : fallback;
    } catch {
      return fallback;
    }
  }

  const getUnlock = () => window.Settings.unlock();
  const rememberPassword = (cardId, password) => window.Settings.rememberPassword(cardId, password);

  /* ---------- Gmail sign-in ---------- */

  let hooks = null;
  let tokenClient = null;
  // The Google access token is kept in memory only, so it's gone when the page closes and nothing on this site
  // can read it from storage; opening the app asks Google again (one click, no consent screen).
  let token = null;
  let busy = false;

  function available() {
    return !!CLIENT_ID && (location.protocol === "https:" || location.protocol === "http:");
  }

  function tokenValid() {
    if (token && typeof token.value === "string" && token.expiresAt > Date.now() + 60000) return true;
    token = null;
    return false;
  }

  function account() {
    return localStorage.getItem(ACCOUNT_KEY) || "";
  }

  function status(state, text) {
    if (hooks) hooks.onStatus({ state, text });
  }

  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (!document.querySelector('script[src="' + GIS_SRC + '"]')) {
        const s = document.createElement("script");
        s.src = GIS_SRC;
        s.async = true;
        s.onerror = () => reject(new Error("Could not load Google sign-in"));
        document.head.appendChild(s);
      }
      const started = Date.now();
      const poll = setInterval(() => {
        if (window.google && google.accounts && google.accounts.oauth2) {
          clearInterval(poll);
          resolve();
        } else if (Date.now() - started > 20000) {
          clearInterval(poll);
          reject(new Error("Could not load Google sign-in"));
        }
      }, 100);
    });
  }

  // What to do once Google hands over a token: "connect" (remember the account), "refresh" (read emails), or
  // { run, fail } from withToken().
  let pending = null;

  function initClient() {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: async (resp) => {
        const next = pending;
        pending = null;
        const fail = (text) => {
          if (next && next.fail) next.fail(new Error(text));
          else status("error", text);
        };
        if (!resp || resp.error || !resp.access_token) {
          fail("Google sign-in cancelled");
          return;
        }
        if (!google.accounts.oauth2.hasGrantedAllScopes(resp, GMAIL_SCOPE, DRIVE_SCOPE)) {
          fail("Tick both permissions on Google's screen (read email, and the app's own Drive data)");
          return;
        }
        token = { value: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
        if (next && next.run) {
          next.run();
          return;
        }
        if (next === "refresh") {
          run();
          return;
        }
        try {
          const email = String((await gmail("/profile")).emailAddress || "").toLowerCase();
          if (!email) throw new Error("Couldn't identify the Gmail account");
          localStorage.setItem(ACCOUNT_KEY, email);
          status("connected", "Connected as " + email);
          if (hooks.onConnected) await hooks.onConnected(email);
        } catch (err) {
          if (err instanceof AuthError) status("error", "Google sign-in expired — connect again");
          else status("error", err.message || "Couldn't connect to Google");
        }
      },
      error_callback: () => {
        const next = pending;
        pending = null;
        if (next && next.fail) next.fail(new Error("Google sign-in cancelled"));
        else status("error", "Google sign-in cancelled");
      },
    });
  }

  /* ---------- Gmail REST ---------- */

  class AuthError extends Error {}

  // Authorised request to a Google API (Gmail here, Drive from settings.js).
  async function api(url, opts) {
    if (!tokenValid()) throw new AuthError("Google sign-in expired");
    const res = await fetch(url, Object.assign({}, opts, { headers: Object.assign({}, opts && opts.headers, { Authorization: "Bearer " + token.value }) }));
    if (res.status === 401) {
      token = null;
      throw new AuthError("Google sign-in expired");
    }
    if (res.status === 403) {
      let reason = "";
      try {
        reason = ((await res.json()).error || {}).message || "";
      } catch {
        /* ignore */
      }
      const which = url.includes("/drive/") ? "Google Drive" : "Gmail";
      throw new Error(/has not been used|is disabled/i.test(reason) ? which + " API isn't enabled in the Google Cloud project" : which + " access denied");
    }
    if (!res.ok) throw Object.assign(new Error("Google request failed (" + res.status + ")"), { status: res.status });
    return res;
  }

  async function gmail(path) {
    return (await api(API + path)).json();
  }

  async function listIds(q) {
    const ids = [];
    let pageToken = "";
    do {
      const data = await gmail("/messages?maxResults=500&q=" + encodeURIComponent(q) + (pageToken ? "&pageToken=" + pageToken : ""));
      for (const m of data.messages || []) ids.push(m.id);
      pageToken = data.nextPageToken || "";
    } while (pageToken);
    return ids;
  }

  function b64urlBytes(data) {
    const bin = atob(String(data).replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  const b64urlText = (data) => new TextDecoder("utf-8").decode(b64urlBytes(data));

  function htmlToText(html) {
    const marked = String(html)
      .replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|li|h\d|table)>/gi, "\n")
      .replace(/<\/t[dh]>/gi, " ");
    return new DOMParser().parseFromString(marked, "text/html").documentElement.textContent || "";
  }

  // Flattens a Gmail message into { id, from, subject, text, day, pdfs: [{ name, attachmentId, data }] }.
  function readMessage(msg) {
    const headers = {};
    const auth = [];
    for (const h of (msg.payload && msg.payload.headers) || []) {
      const name = h.name.toLowerCase();
      if (name === "authentication-results") auth.push(h.value);
      else if (!(name in headers)) headers[name] = h.value;
    }
    let plain = "";
    let html = "";
    const pdfs = [];
    (function walk(part) {
      if (!part) return;
      const mime = (part.mimeType || "").toLowerCase();
      const name = part.filename || "";
      if (name && (/\.pdf$/i.test(name) || mime === "application/pdf")) {
        pdfs.push({ name, attachmentId: part.body && part.body.attachmentId, data: part.body && part.body.data });
      } else if (mime === "text/plain" && part.body && part.body.data && !name) {
        plain += b64urlText(part.body.data) + "\n";
      } else if (mime === "text/html" && part.body && part.body.data && !name) {
        html += b64urlText(part.body.data) + "\n";
      }
      for (const p of part.parts || []) walk(p);
    })(msg.payload);
    const text = plain.trim() ? plain : htmlToText(html);
    return {
      id: msg.id,
      from: headers.from || "",
      auth,
      subject: headers.subject || "",
      text,
      at: Number(msg.internalDate) || Date.now(),
      day: isoDay(new Date(Number(msg.internalDate) || Date.now())),
      pdfs,
    };
  }

  async function pdfBytes(messageId, pdf) {
    if (pdf.data) return b64urlBytes(pdf.data);
    const data = await gmail("/messages/" + messageId + "/attachments/" + pdf.attachmentId);
    return b64urlBytes(data.data);
  }

  /* ---------- Refresh ---------- */

  async function readStatement(m, card, unlock) {
    const hint = passwordHint(m.text);
    let locked = false;
    for (const pdf of m.pdfs) {
      let opened = null;
      try {
        opened = await openPdf(await pdfBytes(m.id, pdf), passwordCandidates(card, hint, unlock));
      } catch (err) {
        if (err instanceof LockedError) locked = true;
        else if (err instanceof AuthError) throw err;
        continue;
      }
      try {
        const lines = await pdfLines(opened.doc, 3);
        const values = extractValues(lines, lines.map((l) => l.text).join("\n"), false, m.day);
        if (values.total !== null) {
          if (opened.password) rememberPassword(card.id, opened.password);
          return { statement: statementRecord(values, card, m.day, "pdf", m.at) };
        }
      } finally {
        opened.task.destroy();
      }
    }
    const values = extractValues(null, flat(m.text), true, m.day);
    if (values.total !== null) return { statement: statementRecord(values, card, m.day, "email", m.at) };
    if (locked) return { locked: { card: card.id, subject: m.subject, day: m.day, hint } };
    return {};
  }

  async function processMessage(m, cards, unlock) {
    const c = classify(m.subject, m.text);
    if (!c) return {};
    const card = cardFor(m.from, m.auth, m.text, cards, unlock);
    if (!card) {
      // From a bank's domain but Gmail couldn't confirm it: possibly spoofed, so it's left out (and counted).
      const domain = domainOf(m.from);
      return cards.some((k) => inDomains(domain, k.senders || [])) && !fromBank(m.from, m.auth, cards).length ? { unverified: true } : {};
    }
    if (c.kind === "statement") return readStatement(m, card, unlock);
    return { txn: { card: card.id, day: m.day, amount: c.amount, kind: c.kind, at: m.at, v: PARSER_VERSION, parsedAt: Date.now() } };
  }

  // Runs fn over items, `size` at a time. The first error stops new work and is rethrown once all have settled.
  async function pool(items, size, fn) {
    let next = 0;
    let stop = null;
    const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
      while (!stop && next < items.length) {
        try {
          await fn(items[next++]);
        } catch (err) {
          stop = stop || err;
        }
      }
    });
    await Promise.all(workers);
    if (stop) throw stop;
  }

  function gmailDate(iso) {
    return iso.replace(/-/g, "/");
  }

  // Only emails from the banks' domains are listed (and read) at all.
  function searchQuery(fromDay, items) {
    const domains = [...new Set(items.flatMap((c) => c.senders || []))];
    return "after:" + gmailDate(addDays(fromDay, -1)) + (domains.length ? " from:(" + domains.join(" OR ") + ")" : "");
  }

  async function run() {
    if (busy) return;
    busy = true;
    try {
      if (hooks.beforeRun && (await hooks.beforeRun()) === false) return;
      status("running", "Finding emails…");
      // Always confirm which account the token belongs to: records from different Gmail accounts never mix.
      const email = String((await gmail("/profile")).emailAddress || "").toLowerCase();
      if (!email) throw new Error("Couldn't identify the Gmail account");
      localStorage.setItem(ACCOUNT_KEY, email);
      const cards = hooks.cards();
      const unlock = getUnlock();
      let auto = JSON.parse(JSON.stringify(hooks.getAuto()));
      if (auto.account && auto.account !== email) auto = {};
      auto.account = email;
      auto.txns = auto.txns || {};
      auto.statements = auto.statements || {};

      const now = new Date();
      const today = isoDay(now);
      const from = isoDay(new Date(now.getFullYear(), now.getMonth() - LOOKBACK_MONTHS, now.getDate()));
      const ids = await listIds(searchQuery(from, cards));

      // Emails already read are skipped, unless the parser, account, card senders or card digits changed.
      const fingerprint = JSON.stringify([
        PARSER_VERSION,
        email,
        cards.map((c) => [c.id, c.bank, c.senders || []]),
        cards.map((c) => ((unlock.cards || {})[c.id] || {}).digits || ""),
      ]);
      const seenStore = readJson(SEEN_KEY, {});
      const seen = new Set();
      if (seenStore.fp === fingerprint) {
        for (const id of seenStore.ids || []) seen.add(id);
        for (const key of ["txns", "statements"]) {
          for (const [id, r] of Object.entries(auto[key])) if (r.v === PARSER_VERSION) seen.add(id);
        }
      }
      const todo = ids.filter((id) => !seen.has(id));
      const locked = [];
      let done = 0;
      let added = 0;
      let failed = 0;
      let unverified = 0;
      await pool(todo, 4, async (id) => {
        let res = {};
        try {
          const m = readMessage(await gmail("/messages/" + id + "?format=full"));
          res = await processMessage(m, cards, unlock);
        } catch (err) {
          // Sign-in problems stop the refresh; anything else skips this email (it's retried next time).
          if (err instanceof AuthError || navigator.onLine === false) throw err;
          failed++;
          res = { failed: true };
        }
        // A re-read email replaces whatever it produced before (or removes it if it's now ignored).
        if (!res.failed && !res.locked) {
          delete auto.txns[id];
          delete auto.statements[id];
        }
        if (res.txn) {
          auto.txns[id] = res.txn;
          added++;
        }
        if (res.statement) {
          auto.statements[id] = res.statement;
          added++;
        }
        if (res.unverified) unverified++;
        if (res.locked) locked.push(res.locked);
        else if (!res.failed) seen.add(id);
        status("running", "Reading emails " + ++done + "/" + todo.length + "…");
      });

      // Keep a year of records. Transactions are complete from `scannedFrom` on, as long as refreshes are
      // less than 3 months apart; after a longer gap coverage restarts at this window.
      const cutoff = addDays(today, -KEEP_DAYS);
      for (const key of ["txns", "statements"]) {
        for (const [id, r] of Object.entries(auto[key])) if (!r.day || r.day < cutoff) delete auto[key][id];
      }
      const lastDay = auto.refreshedAt ? isoDay(new Date(auto.refreshedAt)) : "";
      const continuous = auto.scannedFrom && lastDay && lastDay >= from;
      auto.scannedFrom = continuous && auto.scannedFrom < from ? auto.scannedFrom : from;
      if (auto.scannedFrom < cutoff) auto.scannedFrom = cutoff;
      auto.refreshedAt = Date.now();

      const live = new Set(ids);
      localStorage.setItem(SEEN_KEY, JSON.stringify({ fp: fingerprint, ids: [...seen].filter((id) => live.has(id)) }));
      localStorage.setItem(LOCKED_KEY, JSON.stringify(locked));

      hooks.save(auto);
      const parts = [added ? added + " new" : "nothing new"];
      if (locked.length) parts.push(locked.length + " locked PDF" + (locked.length === 1 ? "" : "s"));
      if (failed) parts.push(failed + " couldn't be read");
      if (unverified) parts.push(unverified + " failed the sender check");
      status(locked.length || failed || unverified ? "warn" : "done", parts.join(" · "));
    } catch (err) {
      if (err instanceof AuthError) status("error", "Gmail sign-in expired — press Refresh again");
      else status("error", navigator.onLine === false ? "Offline" : err.message || "Refresh failed");
    } finally {
      busy = false;
    }
  }

  /* ---------- Finding cards (setup) ---------- */

  /*
   * Which of the cards in cards.js have emails in the last 3 months: [{ id, count, statements }]. Reads only each
   * email's sender, subject and Gmail's short snippet.
   */
  async function detect(progress) {
    const known = window.CARDS || [];
    const now = new Date();
    const from = isoDay(new Date(now.getFullYear(), now.getMonth() - LOOKBACK_MONTHS, now.getDate()));
    const ids = await listIds(searchQuery(from, known));
    const found = new Map();
    let done = 0;
    await pool(ids, 6, async (id) => {
      const msg = await gmail("/messages/" + id + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Authentication-Results");
      const headers = {};
      const auth = [];
      for (const h of (msg.payload && msg.payload.headers) || []) {
        if (h.name.toLowerCase() === "authentication-results") auth.push(h.value);
        else headers[h.name.toLowerCase()] = h.value;
      }
      if (progress) progress(++done, ids.length);
      const card = fromBank(headers.from || "", auth, known)[0];
      const c = card && classify(headers.subject || "", htmlToText(msg.snippet || ""));
      if (!c) return;
      const entry = found.get(card.id) || { id: card.id, count: 0, statements: 0 };
      entry.count++;
      if (c.kind === "statement") entry.statements++;
      found.set(card.id, entry);
    });
    return [...found.values()].sort((a, b) => b.count - a.count);
  }

  /* ---------- Public API ---------- */

  // Both must be called directly from a click so Google's popup isn't blocked.

  // Google's account chooser, then its consent screen (read email + the app's own Drive folder). Emails are read
  // only on Refresh; setup.js takes over from onConnected.
  function connect() {
    if (busy || !available()) return;
    if (!tokenClient) {
      status("error", "Google sign-in isn't loaded yet — try again in a moment");
      return;
    }
    forget();
    pending = "connect";
    status("running", "Waiting for Google sign-in…");
    tokenClient.requestAccessToken({ prompt: "select_account consent" });
  }

  // Reads emails with the connected account; after the ~1 hour sign-in expires, Google re-confirms it first.
  function refresh() {
    if (busy || !available()) return;
    if (!account()) {
      connect();
      return;
    }
    if (tokenValid()) return run();
    if (!tokenClient) {
      status("error", "Google sign-in isn't loaded yet — try again in a moment");
      return;
    }
    pending = "refresh";
    status("running", "Signing in to Gmail…");
    tokenClient.requestAccessToken({ prompt: "", hint: account() });
  }

  function forget() {
    token = null;
    for (const key of [ACCOUNT_KEY, SEEN_KEY, LOCKED_KEY]) localStorage.removeItem(key);
  }

  // Runs fn with a valid sign-in, asking Google for the remembered account first if needed (call from a click).
  function withToken(fn) {
    if (tokenValid()) return Promise.resolve().then(fn);
    if (!tokenClient || !account()) return Promise.reject(new Error("Not signed in"));
    return new Promise((resolve, reject) => {
      pending = { run: () => Promise.resolve().then(fn).then(resolve, reject), fail: reject };
      tokenClient.requestAccessToken({ prompt: "", hint: account() });
    });
  }

  // Signs out for good: revokes the app's access to the Google account (the next connect asks for consent again)
  // and removes everything this app stored in the browser. Resolves once Google has handled the revoke.
  function disconnect() {
    const t = token && token.value;
    token = null;
    for (const store of [localStorage, sessionStorage]) {
      for (const key of Object.keys(store)) if (key.startsWith("vkp-cc-tracker:")) store.removeItem(key);
    }
    status("idle", "");
    if (!t || !(window.google && google.accounts && google.accounts.oauth2)) return Promise.resolve();
    return new Promise((resolve) => {
      google.accounts.oauth2.revoke(t, () => resolve());
      setTimeout(resolve, 3000);
    });
  }

  async function init(h) {
    hooks = h;
    if (!available()) return false;
    try {
      await loadGis();
      initClient();
    } catch {
      /* Refresh reports it when pressed */
    }
    return true;
  }

  window.GmailFetch = {
    available,
    init,
    connect,
    refresh,
    withToken,
    patternNeeds,
    disconnect,
    account,
    ready: () => tokenValid(),
    api,
    detect,
    locked: () => readJson(LOCKED_KEY, []),
    compute,
    // Exposed for tests.
    _test: { classify, cardFor, fromBank, verifiedFrom, passwordHint, parseHint, passwordCandidates, extractValues, statementRecord, pdfLines, openPdf, readMessage, buildLine },
  };
})();
