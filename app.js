(function () {
  "use strict";

  const STORAGE_KEY = "vkp-cc-tracker:v2";
  const LEGACY_KEY = "vkp-cc-tracker:v1";
  const DAY_MS = 86400000;
  const cards = Array.isArray(window.CARDS) ? window.CARDS : [];

  const inrWhole = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  const inrPaise = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 });
  const money = (n) => (Number.isInteger(Math.round(n * 100) / 100) ? inrWhole : inrPaise).format(n);
  const shortDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });
  const fullDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
  const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });
  const shortMonth = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" });

  /* ---------- Dates & months ---------- */

  function today() {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
  }

  function monthKeyOf(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
  }

  function monthFromKey(key) {
    const [y, m] = key.split("-").map(Number);
    return new Date(y, m - 1, 1);
  }

  function shiftMonth(key, delta) {
    const d = monthFromKey(key);
    d.setMonth(d.getMonth() + delta);
    return monthKeyOf(d);
  }

  function parseDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }

  function daysUntil(date) {
    return Math.round((date - today()) / DAY_MS);
  }

  function plural(n, word) {
    return n + " " + word + (n === 1 ? "" : "s");
  }

  /*
   * Storage: { months: { "YYYY-MM": { cardId: { amount, dueDate, paid, updatedAt } } }, auto: { ... } }
   * `months` holds manual entries; `updatedAt` (ms) decides between a manual edit and a Refresh result.
   * `auto` is filled by Refresh (gmail.js): { account, txns, statements, scannedFrom, refreshedAt } — the
   * parsed email records. Bills and unbilled amounts are calculated from them (calc()). An auto bill shows in the
   * month of its due date unless a manual edit is newer than the newest email behind it.
   * Everything stays in this browser; Gmail is the source of truth, so Connect + Refresh rebuilds it anywhere.
   */

  function emptyAuto() {
    return { account: "", txns: {}, statements: {}, scannedFrom: "", refreshedAt: 0 };
  }

  function withAuto(data) {
    const a = data.auto && typeof data.auto === "object" ? data.auto : {};
    data.auto = Object.assign(emptyAuto(), a);
    delete data.auto.calc;
    return data;
  }

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (data && typeof data.months === "object" && data.months) return withAuto(data);
    } catch {
      /* fall through */
    }
    const fresh = withAuto({ months: {} });
    try {
      const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY));
      if (legacy && typeof legacy === "object") {
        fresh.months[monthKeyOf(today())] = legacy;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
        localStorage.removeItem(LEGACY_KEY);
      }
    } catch {
      /* ignore unreadable legacy data */
    }
    return fresh;
  }

  let state = load();

  // Google Drive sync was removed; drop its saved sign-in.
  for (const key of ["vkp-cc-tracker:gdrive-token", "vkp-cc-tracker:gdrive-linked"]) localStorage.removeItem(key);

  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function manualEntry(month, id) {
    return (state.months[month] || {})[id] || null;
  }

  // Bills and unbilled amounts from the Refresh records; recalculated after every change (see refresh()).
  let calcCache = null;
  function calc() {
    if (!calcCache) {
      const has = Object.keys(state.auto.txns).length || Object.keys(state.auto.statements).length;
      calcCache = has && window.GmailFetch ? GmailFetch.compute(state.auto, cards) : { bills: {}, unbilled: {} };
    }
    return calcCache;
  }

  function autoBills(id) {
    return calc().bills[id] || [];
  }

  // The auto bill due in this month (the latest statement if there are two).
  function autoBill(month, id) {
    let found = null;
    for (const b of autoBills(id)) {
      if (b.dueDate && b.dueDate.slice(0, 7) === month && (!found || b.statementDate > found.statementDate)) found = b;
    }
    return found;
  }

  // What a card shows for a month: the auto bill, unless a manual edit is newer than it.
  function entry(month, id) {
    const m = manualEntry(month, id);
    const a = autoBill(month, id);
    if (a && (!m || (Number(m.updatedAt) || 0) < (Number(a.updatedAt) || 0))) {
      return { amount: String(a.amount), dueDate: a.dueDate, paid: a.paid === true, remaining: a.remaining, source: a.source, bill: a };
    }
    const e = m || {};
    return {
      amount: typeof e.amount === "string" ? e.amount : "",
      dueDate: typeof e.dueDate === "string" ? e.dueDate : "",
      paid: e.paid === true,
      source: m ? "manual" : "",
    };
  }

  function update(month, id, patch) {
    const cur = entry(month, id);
    const next = Object.assign({ amount: cur.amount, dueDate: cur.dueDate, paid: cur.paid }, patch, { updatedAt: Date.now() });
    (state.months[month] || (state.months[month] = {}))[id] = next;
    save();
  }

  function normaliseAmount(raw) {
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? String(Math.round(n * 100) / 100) : "";
  }

  function amountOf(e) {
    const n = parseFloat(e.amount);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function statusOf(e) {
    if (e.paid) return { tone: "paid", label: "Paid" };
    const due = parseDate(e.dueDate);
    if (!due) return { tone: "idle", label: e.amount ? "No due date" : "Not set" };
    const n = daysUntil(due);
    if (n < 0) return { tone: "overdue", label: "Overdue " + plural(-n, "day") };
    if (n === 0) return { tone: "urgent", label: "Due today" };
    if (n === 1) return { tone: "urgent", label: "Due tomorrow" };
    if (n <= 5) return { tone: "soon", label: "Due in " + n + " days" };
    return { tone: "ok", label: "Due in " + n + " days" };
  }

  /* ---------- Card facts (limits, fees, statements) ---------- */

  function configNumber(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  // Unpaid amounts for a card across every month. Billed = has a due date, unbilled = no due date yet, plus
  // transactions since the last statement (from Refresh). For a card that Refresh has data for, manual entries
  // without a due date in the months it covers are left out unless edited after the last Refresh, since the
  // transactions now cover that spending.
  function balanceFor(id) {
    let billed = 0;
    let unbilled = 0;
    let billedMonths = 0;
    let nextDue = null;
    const info = calc().unbilled[id];
    const autoUnbilled = info && info.hasData ? info : null;
    const coveredFrom = (state.auto.scannedFrom || "").slice(0, 7);
    const months = new Set(Object.keys(state.months));
    for (const b of autoBills(id)) if (b.dueDate) months.add(b.dueDate.slice(0, 7));
    for (const month of months) {
      const e = entry(month, id);
      const a = e.remaining !== undefined ? Math.max(0, Number(e.remaining) || 0) : amountOf(e);
      if (e.paid || a <= 0) continue;
      const due = parseDate(e.dueDate);
      if (due) {
        billed += a;
        billedMonths++;
        if (!nextDue || due < nextDue.date) nextDue = { date: due, amount: a, status: statusOf(e) };
      } else if (
        !autoUnbilled ||
        month < coveredFrom ||
        (Number((manualEntry(month, id) || {}).updatedAt) || 0) > (Number(state.auto.refreshedAt) || 0)
      ) {
        unbilled += a;
      }
    }
    if (autoUnbilled) {
      unbilled += Number(autoUnbilled.amount) || 0;
      // Refunds since the last statement beyond new spending reduce what's still owed on bills.
      billed = Math.max(0, billed - (Number(autoUnbilled.credit) || 0));
    }
    return { billed, unbilled, total: billed + unbilled, billedMonths, nextDue, auto: autoUnbilled };
  }

  function limitOf(card) {
    return configNumber(card.limit);
  }

  function feeOf(card) {
    const base = configNumber(card.annualFee);
    if (base === null) return null;
    const tax = configNumber(card.feeTax) || 0;
    return { base, tax, total: Math.round(base * (1 + tax / 100) * 100) / 100, free: base === 0 };
  }

  // Renewal stays in this year's month until that month has passed, then moves to next year.
  function nextRenewal(card) {
    const m = configNumber(card.feeMonth);
    if (!m || m < 1 || m > 12 || !Number.isInteger(m)) return null;
    const t = today();
    const year = t.getFullYear() + (t.getMonth() + 1 > m ? 1 : 0);
    return { date: new Date(year, m - 1, 1), inMonths: (year - t.getFullYear()) * 12 + (m - 1 - t.getMonth()) };
  }

  // Next statement generation date; days past the month's end fall on its last day.
  function nextStatement(card) {
    const d = configNumber(card.statementDay);
    if (!d || d < 1 || d > 31) return null;
    const t = today();
    const on = (y, m) => new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate()));
    let date = on(t.getFullYear(), t.getMonth());
    if (date < t) date = on(t.getFullYear(), t.getMonth() + 1);
    return date;
  }

  function inDays(n) {
    if (n === 0) return "Today";
    if (n === 1) return "Tomorrow";
    if (n < 0) return plural(-n, "day") + " ago";
    return "In " + plural(n, "day");
  }

  function pctText(p) {
    return (p > 0 && p < 1 ? "<1" : Math.round(p)) + "%";
  }

  function usageTone(p) {
    return p >= 90 ? "overdue" : p >= 70 ? "soon" : "ok";
  }

  function setMeter(meter, pct) {
    meter.dataset.tone = usageTone(pct);
    meter.firstElementChild.style.width = Math.min(100, Math.max(0, pct)) + "%";
  }

  /* ---------- Shared UI ---------- */

  let currentMonth = monthKeyOf(today());
  let viewMonth = currentMonth;
  let view = "home";
  let selectedId = cards.length ? cards[0].id : null;

  const $ = (id) => document.getElementById(id);
  const grid = $("grid");
  const tileTemplate = $("tile-template");

  if (window.Icons) {
    Icons.hydrate(document);
    for (const tpl of document.querySelectorAll("template")) Icons.hydrate(tpl.content);
  }

  const tiles = new Map();

  function applyHolder(holder, card) {
    holder.removeAttribute("style");
    holder.hidden = !(card.holder && window.CARD_HOLDER);
    if (holder.hidden) return;
    holder.textContent = window.CARD_HOLDER;
    if (card.holder.right) holder.style.right = card.holder.right;
    else holder.style.left = card.holder.x || "8%";
    holder.style.top = card.holder.y || "78%";
    if (card.holder.color) holder.style.color = card.holder.color;
  }

  /* ---------- Monthly view (five-card tiles) ---------- */

  function setEditing(card, on) {
    const t = tiles.get(card.id);
    t.editing = on;
    t.el.classList.toggle("is-editing", on);
    t.amount.disabled = !on;
    t.due.disabled = !on;
    if (on) {
      const e = entry(viewMonth, card.id);
      t.amount.value = e.amount;
      t.due.value = e.dueDate;
      t.amount.focus();
    }
  }

  function commit(card) {
    const t = tiles.get(card.id);
    update(viewMonth, card.id, { amount: normaliseAmount(t.amount.value), dueDate: t.due.value });
    setEditing(card, false);
    refresh();
    t.editBtn.focus();
  }

  function cancel(card) {
    const t = tiles.get(card.id);
    setEditing(card, false);
    t.editBtn.focus();
  }

  function renderTile(card) {
    const el = tileTemplate.content.firstElementChild.cloneNode(true);
    const img = el.querySelector(".card-img");

    el.style.setProperty("--accent", card.accent || "#888");
    img.src = card.image;
    img.alt = card.bank + " " + card.name + " credit card";
    img.addEventListener("load", () => {
      el.classList.toggle("is-portrait", img.naturalHeight > img.naturalWidth);
    });
    el.querySelector(".bank").textContent = card.bank;
    el.querySelector(".name").textContent = card.name;
    applyHolder(el.querySelector(".holder"), card);

    const t = {
      el,
      editing: false,
      amount: el.querySelector(".amount"),
      due: el.querySelector(".due"),
      amountValue: el.querySelector(".amount-value"),
      dueValue: el.querySelector(".due-value"),
      toggle: el.querySelector(".paid-toggle"),
      editBtn: el.querySelector(".edit-btn"),
      src: el.querySelector(".src"),
    };
    tiles.set(card.id, t);

    t.editBtn.addEventListener("click", () => setEditing(card, true));
    el.querySelector(".save-btn").addEventListener("click", () => commit(card));
    el.querySelector(".cancel-btn").addEventListener("click", () => cancel(card));
    for (const input of [t.amount, t.due]) {
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          commit(card);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          cancel(card);
        }
      });
    }
    t.toggle.addEventListener("click", () => {
      update(viewMonth, card.id, { paid: !entry(viewMonth, card.id).paid });
      refresh();
    });

    setEditing(card, false);
    return el;
  }

  function renderMonthly() {
    for (const card of cards) {
      const t = tiles.get(card.id);
      const e = entry(viewMonth, card.id);
      const s = statusOf(e);
      const due = parseDate(e.dueDate);

      t.el.dataset.tone = s.tone;
      t.el.classList.toggle("is-paid", e.paid);
      t.el.querySelector(".pill").textContent = s.label;
      t.toggle.setAttribute("aria-checked", String(e.paid));
      t.toggle.querySelector(".paid-text").textContent = e.paid ? "Paid" : "Mark as paid";

      t.amountValue.textContent = e.amount ? money(amountOf(e)) : "—";
      t.amountValue.classList.toggle("is-empty", !e.amount);
      t.dueValue.textContent = due ? fullDate.format(due) : "—";
      t.dueValue.classList.toggle("is-empty", !due);
      const src = sourceOf(e);
      t.src.textContent = src.text;
      t.src.title = src.title;
    }
    $("month-label").textContent = monthName.format(monthFromKey(viewMonth));
    $("this-month").hidden = viewMonth === currentMonth;
  }

  // Where a tile's amount came from (shown next to "Amount due").
  function sourceOf(e) {
    const b = e.bill;
    if (!b) return { text: "", title: "" };
    const stmt = "statement of " + shortDate.format(parseDate(b.statementDate));
    let text = b.source === "txns" ? "· estimated" : "· from statement";
    let title =
      b.source === "pdf" ? "From the " + stmt + " (PDF)" :
      b.source === "email" ? "From the " + stmt + " email" :
      "Sum of " + plural(b.count || 0, "transaction") + " up to " + shortDate.format(parseDate(b.statementDate)) + "; no statement found";
    if (b.rolled) title += " · unpaid amount carried into the next statement";
    else if (!b.paid && b.remaining < b.amount) {
      text += " · " + money(b.remaining) + " left";
      title += " · " + money(b.amount - b.remaining) + " paid so far";
    }
    return { text, title };
  }

  function showMonth(key) {
    viewMonth = key;
    for (const card of cards) setEditing(card, false);
    renderMonthly();
  }

  $("prev-month").addEventListener("click", () => showMonth(shiftMonth(viewMonth, -1)));
  $("next-month").addEventListener("click", () => showMonth(shiftMonth(viewMonth, 1)));
  $("this-month").addEventListener("click", () => showMonth(currentMonth));

  /* ---------- Home view ---------- */

  const rowTemplate = $("row-template");
  const rows = new Map();

  for (const card of cards) {
    const li = rowTemplate.content.firstElementChild.cloneNode(true);
    const btn = li.querySelector(".row");
    btn.style.setProperty("--accent", card.accent || "#888");
    btn.querySelector(".row-thumb img").src = card.image;
    btn.querySelector(".row-title").textContent = card.name;
    btn.querySelector(".row-bank").textContent = card.bank;
    btn.setAttribute("aria-label", card.bank + " " + card.name + " — open card details");
    btn.addEventListener("click", () => {
      selectedId = card.id;
      renderDetail();
      goTo("cards");
    });
    $("h-rows").appendChild(li);
    rows.set(card.id, btn);
  }

  // Totals (outstanding = billed + unbilled across all months) and one row per card, sorted by outstanding:
  // outstanding, utilisation of its limit, annual fee and next renewal.
  function renderHome() {
    let billed = 0;
    let unbilled = 0;
    const order = [];

    for (const card of cards) {
      const bal = balanceFor(card.id);
      order.push([card.id, bal.total]);
      const limit = limitOf(card);
      const fee = feeOf(card);
      const renewal = nextRenewal(card);
      billed += bal.billed;
      unbilled += bal.unbilled;

      const row = rows.get(card.id);
      const pct = limit ? (bal.total / limit) * 100 : 0;
      row.querySelector(".row-out").textContent = money(bal.total);
      row.querySelector(".row-pct").textContent = limit ? pctText(pct) : "—";
      setMeter(row.querySelector(".meter"), pct);

      const feeEl = row.querySelector(".row-fee");
      feeEl.textContent = !fee ? "—" : fee.free ? "Free" : money(fee.total);
      feeEl.classList.toggle("is-free", !!fee && fee.free);
      feeEl.title = fee && !fee.free && fee.tax ? money(fee.base) + " + " + fee.tax + "% GST" : "";

      const renewEl = row.querySelector(".row-renew");
      renewEl.textContent = fee && !fee.free && renewal ? shortMonth.format(renewal.date) : "—";
      renewEl.classList.toggle("is-soon", !!renewal && !(fee && fee.free) && renewal.inMonths <= 1);
      renewEl.classList.toggle("is-none", !(fee && !fee.free && renewal));
    }

    $("h-outstanding").textContent = money(billed + unbilled);
    $("h-billed").textContent = money(billed);
    $("h-unbilled").textContent = money(unbilled);

    // Highest outstanding first; ties keep the cards.js order.
    order.sort((a, b) => b[1] - a[1]);
    const list = $("h-rows");
    order.forEach(([id], i) => {
      const li = rows.get(id).parentElement;
      if (list.children[i] !== li) list.insertBefore(li, list.children[i] || null);
    });
  }

  /* ---------- Cards view: one card at a time ---------- */

  const detailEl = $("detail");
  const detailImg = $("detail-img");
  const picker = $("picker");
  const chips = new Map();

  // One details panel per card. Desktop shows the selected one next to the card image;
  // phones show them all as a sideways swipe carousel (no image).
  const track = $("detail-track");
  const detailTemplate = $("detail-template");
  const panels = new Map();
  for (const card of cards) {
    const panel = detailTemplate.content.firstElementChild.cloneNode(true);
    panel.dataset.card = card.id;
    panel.setAttribute("aria-label", card.bank + " " + card.name);
    track.appendChild(panel);
    panels.set(card.id, panel);
  }

  function fillPanel(card, panel) {
    const q = (c) => panel.querySelector("." + c);
    const thumb = q("d-thumb");
    if (thumb.getAttribute("src") !== card.image) thumb.src = card.image;
    q("d-name").textContent = card.bank + " " + card.name;
    const limit = limitOf(card);
    const bal = balanceFor(card.id);

    q("d-limit").textContent = limit === null ? "—" : money(limit);
    q("d-outstanding").textContent = money(bal.total);
    q("d-billed").textContent = money(bal.billed);
    q("d-billed-sub").textContent = bal.nextDue
      ? "Next due " + shortDate.format(bal.nextDue.date) + " · " + bal.nextDue.status.label.toLowerCase()
      : "No pending dues";
    q("d-unbilled").textContent = money(bal.unbilled);
    q("d-unbilled-sub").textContent =
      bal.auto && bal.auto.since
        ? "Since " + shortDate.format(parseDate(bal.auto.since)) + " · " + plural(bal.auto.count || 0, "transaction")
        : "No due date yet";

    const available = q("d-available");
    const meter = q("d-meter");
    if (limit === null) {
      available.textContent = "—";
      available.classList.remove("is-negative");
      meter.hidden = true;
      q("d-meter-text").textContent = "";
    } else {
      const left = limit - bal.total;
      const pct = limit > 0 ? (bal.total / limit) * 100 : 0;
      available.textContent = (left < 0 ? "−" : "") + money(Math.abs(left));
      available.classList.toggle("is-negative", left < 0);
      meter.hidden = limit <= 0;
      setMeter(meter, pct);
      q("d-meter-text").textContent = pctText(pct) + " used · " + money(bal.total) + " of " + money(limit);
    }

    const st = nextStatement(card);
    q("d-statement").textContent = st ? shortDate.format(st) : "—";
    q("d-statement-sub").textContent = st
      ? ordinal(configNumber(card.statementDay)) + " monthly · " + inDays(daysUntil(st)).toLowerCase()
      : "";

    const fee = feeOf(card);
    const rn = nextRenewal(card);
    if (!fee) {
      q("d-fee").textContent = "—";
      q("d-fee-sub").textContent = "";
    } else if (fee.free) {
      q("d-fee").textContent = "Lifetime free";
      q("d-fee-sub").textContent = "No renewal fee";
    } else {
      q("d-fee").textContent = money(fee.total);
      const parts = [money(fee.base) + (fee.tax ? " + " + fee.tax + "% GST" : "")];
      if (rn) parts.push("renews " + (rn.inMonths === 0 ? "this month" : shortMonth.format(rn.date)));
      q("d-fee-sub").textContent = parts.join(" · ");
    }
  }

  // Updates everything that depends on which card is selected (image, title, dots, visible panel).
  function showSelected() {
    const card = cards.find((c) => c.id === selectedId) || cards[0];
    if (!card) return;
    selectedId = card.id;
    for (const [id, chip] of chips) chip.setAttribute("aria-checked", String(id === card.id));
    for (const [id, panel] of panels) panel.classList.toggle("is-selected", id === card.id);

    detailEl.style.setProperty("--accent", card.accent || "#888");
    if (detailImg.getAttribute("src") !== card.image) {
      detailEl.classList.remove("is-portrait");
      detailImg.src = card.image;
    }
    detailImg.alt = card.bank + " " + card.name + " credit card";
    applyHolder($("detail-holder"), card);
    $("detail-title").textContent = card.bank + " " + card.name;
  }

  function renderDetail() {
    for (const card of cards) fillPanel(card, panels.get(card.id));
    showSelected();
  }

  /* Phone carousel: scrolling picks the card; picking a card scrolls to it. */
  function panelIndexInView() {
    const step = track.children.length > 1 ? track.children[1].offsetLeft - track.children[0].offsetLeft : track.clientWidth;
    return Math.max(0, Math.min(cards.length - 1, Math.round(track.scrollLeft / (step || 1))));
  }

  function scrollTrackTo(id, instant) {
    const panel = panels.get(id);
    if (!panel || track.scrollWidth <= track.clientWidth) return;
    const left = panel.offsetLeft - track.children[0].offsetLeft;
    track.scrollTo({ left, behavior: instant || REDUCED_MOTION ? "instant" : "smooth" });
  }

  let trackTimer = null;
  track.addEventListener(
    "scroll",
    () => {
      if (track.scrollWidth <= track.clientWidth) return;
      // Dots follow the finger immediately; the URL/title settle once scrolling stops.
      const live = cards[panelIndexInView()];
      for (const [id, chip] of chips) chip.setAttribute("aria-checked", String(id === live.id));
      clearTimeout(trackTimer);
      trackTimer = setTimeout(() => {
        const card = cards[panelIndexInView()];
        if (card.id !== selectedId) {
          selectedId = card.id;
          showSelected();
        }
      }, 90);
    },
    { passive: true },
  );


  function ordinal(n) {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  detailImg.addEventListener("load", () => {
    detailEl.classList.toggle("is-portrait", detailImg.naturalHeight > detailImg.naturalWidth);
  });

  function selectCard(id) {
    selectedId = id;
    showSelected();
    scrollTrackTo(id);
    const chip = chips.get(id);
    if (chip && picker.scrollWidth > picker.clientWidth) {
      picker.scrollTo({ left: chip.offsetLeft - (picker.clientWidth - chip.offsetWidth) / 2, behavior: "smooth" });
    }
  }

  function stepCard(delta) {
    if (!cards.length) return;
    const i = Math.max(0, cards.findIndex((c) => c.id === selectedId));
    selectCard(cards[(i + delta + cards.length) % cards.length].id);
  }

  for (const card of cards) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.setAttribute("role", "radio");
    chip.title = card.bank + " " + card.name;
    chip.setAttribute("aria-label", card.bank + " " + card.name);
    const img = document.createElement("img");
    img.src = card.image;
    img.alt = "";
    const label = document.createElement("span");
    label.textContent = card.name;
    chip.append(img, label);
    chip.addEventListener("click", () => selectCard(card.id));
    picker.appendChild(chip);
    chips.set(card.id, chip);
  }

  $("detail-prev").addEventListener("click", () => stepCard(-1));
  $("detail-next").addEventListener("click", () => stepCard(1));
  document.addEventListener("keydown", (ev) => {
    if (view !== "cards" || ev.altKey || ev.metaKey || ev.ctrlKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
    if (ev.key === "ArrowLeft") stepCard(-1);
    else if (ev.key === "ArrowRight") stepCard(1);
  });

  /*
   * Sections (portfolio-style): Home, Monthly and Cards are stacked full-screen pages. Scrolling snaps from
   * one to the next and the nav icons scroll to a page. Like the portfolio, the URL never changes while
   * moving around. A link such as #monthly or #cards/<card-id> still opens that page/card once, after
   * which the hash is cleared from the address bar.
   */

  const VIEWS = ["home", "monthly", "cards"];
  const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Reads a deep link (#monthly, #cards/<card-id>) and removes it from the address bar.
  function readHash() {
    const hash = location.hash;
    if (hash) history.replaceState(null, "", location.pathname + location.search);
    const m = /^#(monthly|cards)(?:\/(.+))?$/.exec(hash);
    if (!m) return "home";
    if (m[1] === "cards" && m[2] && cards.some((c) => c.id === decodeURIComponent(m[2]))) {
      selectedId = decodeURIComponent(m[2]);
    }
    return m[1];
  }

  // Phones (≤760px) show one page at a time with a bottom tab bar; desktop stacks pages and snaps on scroll.
  const MOBILE = window.matchMedia("(max-width: 760px)");

  function setActive(next) {
    if (next === view) return;
    view = next;
    document.body.dataset.view = view;
    for (const v of VIEWS) $("view-" + v).classList.toggle("is-active", v === view);
    for (const tab of document.querySelectorAll(".tab")) {
      if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    if (view !== "monthly") for (const card of cards) setEditing(card, false);
  }

  function goTo(next, instant) {
    const target = VIEWS.includes(next) ? next : "home";
    if (MOBILE.matches) {
      setActive(target);
      window.scrollTo({ top: 0, behavior: "instant" });
      if (target === "monthly") syncDots();
      if (target === "cards") scrollTrackTo(selectedId, true);
      return;
    }
    $("view-" + target).scrollIntoView({ behavior: instant || REDUCED_MOTION ? "instant" : "smooth", block: "start" });
    setActive(target);
  }

  // Switching between phone and desktop layouts keeps the current page in view.
  MOBILE.addEventListener("change", () => goTo(view || "home", true));

  /* ---------- Phone: Monthly carousel dots ---------- */

  const dots = $("grid-dots");
  for (const card of cards) {
    const dot = document.createElement("span");
    dot.className = "dot";
    dots.appendChild(dot);
  }

  function syncDots() {
    const tiles = grid.children;
    if (!tiles.length) return;
    const step = tiles.length > 1 ? tiles[1].offsetLeft - tiles[0].offsetLeft : grid.clientWidth;
    const i = Math.max(0, Math.min(tiles.length - 1, Math.round(grid.scrollLeft / (step || 1))));
    [...dots.children].forEach((d, j) => d.classList.toggle("is-on", j === i));
  }

  grid.addEventListener("scroll", syncDots, { passive: true });

  /* ---------- Phone: swipe the card image to change card ---------- */

  let touchX = null;
  let touchY = null;
  const detailStage = document.querySelector(".detail-stage");
  detailStage.addEventListener(
    "touchstart",
    (ev) => {
      touchX = ev.touches[0].clientX;
      touchY = ev.touches[0].clientY;
    },
    { passive: true },
  );
  detailStage.addEventListener(
    "touchend",
    (ev) => {
      if (touchX === null) return;
      const dx = ev.changedTouches[0].clientX - touchX;
      const dy = ev.changedTouches[0].clientY - touchY;
      touchX = touchY = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) stepCard(dx < 0 ? 1 : -1);
    },
    { passive: true },
  );

  function refresh() {
    calcCache = null;
    renderMonthly();
    renderHome();
    renderDetail();
  }

  for (const tab of document.querySelectorAll(".tab")) {
    tab.addEventListener("click", () => goTo(tab.dataset.view));
  }
  window.addEventListener("hashchange", () => {
    const next = readHash();
    renderDetail();
    goTo(next);
  });

  // Whichever page fills most of the screen is the active one.
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(e.target.id.replace("view-", ""));
    },
    { threshold: 0.55 },
  );
  for (const v of VIEWS) observer.observe($("view-" + v));

  view = null;

  // One row on desktop for up to 6 cards; beyond that, split into two rows.
  grid.style.setProperty("--cols", String(cards.length <= 6 ? Math.max(cards.length, 1) : Math.ceil(cards.length / 2)));
  for (const card of cards) grid.appendChild(renderTile(card));
  const initial = readHash();
  refresh();
  goTo(initial, true);
  syncDots();

  window.addEventListener("storage", (ev) => {
    if (ev.key !== STORAGE_KEY) return;
    state = load();
    refresh();
    if (!refreshWrap.hidden) renderGmailStatus();
  });

  // Keep statuses accurate and roll over to the new month if the page stays open.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    const nowMonth = monthKeyOf(today());
    if (nowMonth !== currentMonth) {
      const wasOnCurrent = viewMonth === currentMonth;
      currentMonth = nowMonth;
      if (wasOnCurrent) viewMonth = currentMonth;
    }
    refresh();
  });

  /* ---------- Gmail Refresh (optional, see gmail.js) ---------- */

  const refreshWrap = $("refresh-wrap");
  const refreshBtn = $("refresh-btn");
  const connectBtn = $("connect-btn");
  const refreshStatus = $("refresh-status");
  const unlockBtn = $("unlock-open");
  const unlockDialog = $("unlock-dialog");
  const unlockForm = $("unlock-form");
  const stamp = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
  let gmailStatus = { state: "idle", text: "" };

  function refreshedText() {
    const at = state.auto.refreshedAt;
    if (!at) return "Not refreshed yet";
    const d = new Date(at);
    return "Updated " + (monthKeyOf(d) === monthKeyOf(today()) && d.getDate() === today().getDate() ? clock : stamp).format(d);
  }

  // Not connected: only "Connect Gmail". Connected: the lock (unlock details) and Refresh.
  function renderGmailStatus() {
    const { state: s, text } = gmailStatus;
    const acct = GmailFetch.account();
    const busy = s === "running";
    refreshWrap.dataset.state = s;
    connectBtn.hidden = !!acct;
    refreshBtn.hidden = unlockBtn.hidden = !acct;
    connectBtn.disabled = refreshBtn.disabled = busy;
    refreshBtn.setAttribute("aria-busy", String(busy && !!acct));
    refreshBtn.title = acct ? "Read bank emails from " + acct + " and update all cards" : "";
    refreshStatus.textContent =
      busy || s === "error" || s === "connected" ? text :
      !acct ? "Gmail not connected" :
      s === "done" || s === "warn" ? refreshedText() + " · " + text :
      refreshedText();
    unlockBtn.toggleAttribute("data-alert", GmailFetch.locked().length > 0);
    if (unlockDialog.open) renderGmailAccount();
  }

  // Refresh hands over the updated email records; bills are recalculated from them on render.
  function saveAuto(auto) {
    state.auto = Object.assign(emptyAuto(), auto);
    save();
    refresh();
  }

  function renderGmailAccount() {
    const acct = GmailFetch.account();
    $("gmail-account").textContent = acct || "Not connected";
    $("gmail-switch").textContent = acct ? "Switch account" : "Connect Gmail";
    $("gmail-disconnect").hidden = !acct;
  }

  function openUnlock() {
    const u = GmailFetch.getUnlock();
    unlockForm.elements.name.value = u.name;
    unlockForm.elements.dob.value = u.dob;
    unlockForm.elements.mobile.value = u.mobile;
    unlockForm.elements.pan.value = u.pan;
    const rows = $("unlock-cards");
    rows.querySelectorAll(".unlock-row").forEach((r) => r.remove());
    for (const card of cards) {
      const c = u.cards[card.id] || {};
      const row = document.createElement("div");
      row.className = "unlock-row";
      row.dataset.card = card.id;
      const name = document.createElement("span");
      name.className = "unlock-card";
      name.textContent = card.bank + " " + card.name;
      const digits = document.createElement("input");
      digits.className = "digits";
      digits.inputMode = "numeric";
      digits.maxLength = 6;
      digits.autocomplete = "off";
      digits.placeholder = "1234";
      digits.value = c.digits || "";
      digits.setAttribute("aria-label", card.bank + " " + card.name + " last digits");
      const pass = document.createElement("input");
      pass.className = "password";
      pass.type = "password";
      pass.autocomplete = "new-password";
      pass.placeholder = c.learned ? "Found automatically" : "Optional";
      pass.value = c.password || "";
      pass.setAttribute("aria-label", card.bank + " " + card.name + " statement password");
      row.append(name, digits, pass);
      rows.appendChild(row);
    }
    const locked = GmailFetch.locked();
    const list = $("unlock-locked-list");
    list.replaceChildren();
    for (const l of locked) {
      const card = cards.find((c) => c.id === l.card);
      const li = document.createElement("li");
      const head = document.createElement("strong");
      head.textContent = (card ? card.bank + " " + card.name : l.card) + " · " + shortDate.format(parseDate(l.day));
      const hint = document.createElement("span");
      hint.textContent = l.hint || l.subject;
      li.append(head, hint);
      list.appendChild(li);
    }
    $("unlock-locked").hidden = !locked.length;
    renderGmailAccount();
    unlockDialog.showModal();
  }

  function saveUnlock() {
    const f = unlockForm.elements;
    const u = GmailFetch.getUnlock();
    u.name = f.name.value.trim();
    u.dob = f.dob.value;
    u.mobile = f.mobile.value.replace(/\D/g, "");
    u.pan = f.pan.value.trim().toUpperCase();
    for (const row of $("unlock-cards").querySelectorAll(".unlock-row")) {
      const c = u.cards[row.dataset.card] || {};
      const digits = row.querySelector(".digits").value.replace(/\D/g, "");
      if (digits !== (c.digits || "")) delete c.learned;
      c.digits = digits;
      c.password = row.querySelector(".password").value;
      u.cards[row.dataset.card] = c;
    }
    GmailFetch.setUnlock(u);
    unlockDialog.close();
  }

  if (window.GmailFetch && GmailFetch.available()) {
    refreshWrap.hidden = false;
    refreshBtn.addEventListener("click", () => GmailFetch.refresh());
    connectBtn.addEventListener("click", () => GmailFetch.connect());
    unlockBtn.addEventListener("click", openUnlock);
    $("unlock-save").addEventListener("click", saveUnlock);
    $("unlock-cancel").addEventListener("click", () => unlockDialog.close());
    $("gmail-switch").addEventListener("click", () => {
      unlockDialog.close();
      GmailFetch.connect();
    });
    $("gmail-disconnect").addEventListener("click", () => {
      if (confirm("Disconnect this Gmail account? Refreshed data stays in the app.")) {
        GmailFetch.disconnect();
        renderGmailAccount();
      }
    });
    unlockForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      saveUnlock();
    });
    GmailFetch.init({
      cards: () => cards,
      getAuto: () => state.auto,
      save: saveAuto,
      onStatus: (s) => {
        gmailStatus = s;
        renderGmailStatus();
      },
    });
    renderGmailStatus();
  }
})();
