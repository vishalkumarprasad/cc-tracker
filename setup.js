/*
 * Connect + setup screen.
 *
 * Every visit starts with a gate over the greyed-out app: "Connect Google" the first time, "Continue as …" after
 * that (the Google sign-in is kept in memory only). After signing in, the setup saved in that account's Drive is
 * restored; if there is none, Gmail is scanned for credit cards and the setup form opens: tick the cards to track
 * (or add others) and fill in what emails can't tell (annual fee, renewal month, ...). Saving stores it
 * (settings.js) and reloads the app with just those cards. ⚙ reopens the form.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const gate = $("gate");
  const form = $("setup-form");
  const list = $("setup-cards");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  let rows = [];
  let editing = false;
  let scanning = false;
  let nextKey = 1;

  /* ---------- Gate ---------- */

  function show(step) {
    gate.hidden = false;
    gate.dataset.step = step;
    document.body.classList.add("is-gated");
    for (const el of gate.querySelectorAll("[data-step]")) el.hidden = el.dataset.step !== step;
  }

  function hide() {
    gate.hidden = true;
    document.body.classList.remove("is-gated");
    $("gate-status").textContent = "";
  }

  function loading(text) {
    $("gate-loading").textContent = text;
    show("loading");
  }

  const reload = () => location.reload();

  // Status from gmail.js: errors during connect show on the gate.
  function onStatus(s) {
    if (gate.hidden || form.hidden === false) return;
    if (s.state === "error") {
      $("gate-status").textContent = s.text;
      show("connect");
    } else if (s.state === "running" && $("gate-status")) {
      $("gate-status").textContent = s.text;
    }
  }

  // After Google sign-in: restore the setup from Drive (or start a new one), then show the app and refresh.
  async function onConnected(email) {
    if (Settings.account() && Settings.account() !== email) Settings.reset(email);
    else Settings.setAccount(email);
    const had = Settings.hasCards();
    if (!had) loading("Looking for your saved setup in " + email + "'s Google Drive…");
    try {
      await Settings.sync();
      if (Settings.hasCards()) {
        if (!had || Settings.cardsChangedSinceLoad()) reload();
        else if (!form.hidden && editing) $("setup-account").textContent = "Connected as " + email;
        else {
          hide();
          GmailFetch.refresh();
        }
        return;
      }
    } catch (err) {
      if (had) return;
      $("gate-status").textContent = (err && err.message) || "Couldn't read your saved setup";
      show("connect");
      return;
    }
    open(false);
  }

  /* ---------- Setup form ---------- */

  const blank = () => ({
    key: nextKey++,
    checked: false,
    id: "",
    bank: "",
    bankName: "",
    name: "",
    digits: "",
    annualFee: "",
    feeTax: 18,
    feeMonth: "",
    limit: "",
    statementDay: "",
    password: "",
    count: 0,
    statements: 0,
    detected: false,
  });

  const PRESET_FIELDS = ["annualFee", "feeTax", "feeMonth", "limit", "statementDay"];

  // Without statements in Gmail there's nothing to read the statement day from, so it has to be typed in.
  const needsDay = (r) => !String(r.statementDay ?? "").trim() && (r.detected ? !r.statements : !r.id);

  // Known cards (cards.js presets) fill in their fee, renewal month, limit and statement day; digits and a PDF
  // password typed in the previous version carry over to the card with the same last 4 digits.
  function newRow(fields) {
    const preset = Settings.presetFor(fields.bank, fields.name);
    const defaults = preset
      ? { annualFee: preset.annualFee ?? "", feeTax: preset.feeTax ?? 18, feeMonth: preset.feeMonth ?? "", limit: preset.limit ?? "", statementDay: preset.statementDay ?? "" }
      : {};
    const old = fields.digits && ((Settings.legacy() || {}).cards || []).find((c) => c.digits.slice(-4) === fields.digits);
    const carried = old ? { digits: old.digits.length > fields.digits.length ? old.digits : fields.digits, password: old.password } : {};
    return Object.assign(blank(), defaults, fields, carried);
  }

  function open(edit) {
    editing = edit;
    const s = Settings.get();
    rows = s.cards.map((c) => Object.assign(blank(), c, { checked: true, feeMonth: c.feeMonth ?? "", annualFee: c.annualFee ?? "", limit: c.limit ?? "", statementDay: c.statementDay ?? "" }));
    const old = Settings.legacy() || {};
    form.elements.name.value = s.profile.name || old.name || "";
    form.elements.dob.value = s.profile.dob || old.dob || "";
    form.elements.mobile.value = s.profile.mobile || old.mobile || "";
    $("setup-account").textContent = GmailFetch.account() ? "Connected as " + GmailFetch.account() : "Not connected";
    $("setup-cancel").hidden = !edit;
    $("setup-error").textContent = "";
    $("setup-save").disabled = false;
    scanStatus(edit ? "Scan Gmail to look for cards you haven't added." : "");
    renderRows();
    renderLocked();
    show("setup");
    if (!edit) scan();
  }

  function scanStatus(text) {
    $("setup-scan-status").textContent = text;
  }

  async function scan() {
    if (scanning) return;
    if (!GmailFetch.ready()) {
      scanStatus("Connect Google again to scan Gmail (Switch account).");
      return;
    }
    scanning = true;
    $("setup-scan").disabled = true;
    scanStatus("Looking for cards in Gmail…");
    try {
      const found = await GmailFetch.detect((done, total) => scanStatus("Looking for cards in Gmail… " + done + "/" + total));
      for (const f of found) {
        const row =
          rows.find((r) => r.bank === f.bank && f.digits && String(r.digits).slice(-4) === f.digits) ||
          (!f.digits ? rows.find((r) => r.bank === f.bank && !r.digits) : null);
        if (row) Object.assign(row, { count: f.count, statements: f.statements, detected: true });
        else rows.push(newRow({ bank: f.bank, digits: f.digits, name: f.name, count: f.count, statements: f.statements, detected: true }));
      }
      scanStatus(
        found.length
          ? found.length + " card" + (found.length === 1 ? "" : "s") + " found in the last 3 months — tick the ones to track."
          : "No card emails found in the last 3 months — add your cards below.",
      );
    } catch (err) {
      scanStatus((err && err.message) || "Couldn't scan Gmail");
    } finally {
      scanning = false;
      $("setup-scan").disabled = false;
      renderRows();
    }
  }

  function bankLabel(r) {
    const b = Settings.bankById(r.bank);
    return b ? b.name : r.bank === "other" ? r.bankName || "Other bank" : "Choose bank";
  }

  function thumbFor(r) {
    const preset = Settings.presetFor(r.bank, r.name);
    if (preset) return preset.image;
    const b = Settings.bankById(r.bank);
    return Settings.cardImage(bankLabel(r), r.name || "", (b && b.accent) || "#5b6b7d", r.digits);
  }

  function field(labelText, input, wide) {
    const label = document.createElement("label");
    label.className = "dfield" + (wide ? " wide" : "");
    const span = document.createElement("span");
    span.className = "label";
    span.textContent = labelText;
    label.append(span, input);
    return label;
  }

  function input(row, key, attrs) {
    const el = document.createElement(attrs.tag || "input");
    for (const [k, v] of Object.entries(attrs)) if (k !== "tag" && k !== "options") el.setAttribute(k, v);
    for (const [value, text] of attrs.options || []) {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = text;
      el.appendChild(o);
    }
    el.value = row[key] ?? "";
    el.addEventListener("input", () => {
      row[key] = el.value;
      if (key === "name" || key === "bank") fillFromPreset(row);
      if (key === "name" || key === "digits" || key === "bank" || key === "bankName") renderHead(row);
      if (key === "bank") renderRows();
      if (key === "statementDay") updateDayHint(row);
    });
    (inputs.get(row.key) || inputs.set(row.key, {}).get(row.key))[key] = el;
    return el;
  }

  const heads = new Map();
  const inputs = new Map();

  // A known card (cards.js preset) fills in the details still empty when its name is typed.
  function fillFromPreset(r) {
    const preset = Settings.presetFor(r.bank, r.name);
    if (!preset) return;
    const els = inputs.get(r.key) || {};
    for (const k of PRESET_FIELDS) {
      // GST 18% is only the starting value, so a preset may replace it (e.g. 0 for a lifetime-free card).
      const filled = String(r[k] ?? "").trim() !== "" && !(k === "feeTax" && Number(r[k]) === 18);
      if (filled || preset[k] === null || preset[k] === undefined) continue;
      r[k] = preset[k];
      if (els[k]) els[k].value = preset[k];
    }
    updateDayHint(r);
  }

  function updateDayHint(r) {
    const el = (inputs.get(r.key) || {}).statementDay;
    if (el) el.placeholder = needsDay(r) ? "Needed — no statements in Gmail" : "From statements";
  }

  function renderHead(r) {
    const h = heads.get(r.key);
    if (!h) return;
    h.img.src = thumbFor(r);
    h.title.textContent = (bankLabel(r) + " " + (r.name || "")).trim();
    const bits = [];
    if (r.digits) bits.push("•••• " + String(r.digits).slice(-4));
    if (r.detected) bits.push(r.count + " email" + (r.count === 1 ? "" : "s"));
    else if (!r.id) bits.push("added by you");
    h.sub.textContent = bits.join(" · ");
  }

  function renderRows() {
    list.replaceChildren();
    heads.clear();
    inputs.clear();
    if (!rows.length) {
      const p = document.createElement("p");
      p.className = "dialog-note";
      p.textContent = scanning ? "" : "No cards yet.";
      list.appendChild(p);
    }
    for (const r of rows) {
      const card = document.createElement("div");
      card.className = "setup-card" + (r.checked ? " is-on" : "");

      const pick = document.createElement("label");
      pick.className = "setup-pick";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = r.checked;
      box.addEventListener("change", () => {
        r.checked = box.checked;
        card.classList.toggle("is-on", r.checked);
      });
      const img = document.createElement("img");
      img.className = "setup-thumb";
      img.alt = "";
      const text = document.createElement("span");
      text.className = "setup-title";
      const title = document.createElement("strong");
      const sub = document.createElement("span");
      sub.className = "sub";
      text.append(title, sub);
      pick.append(box, img, text);
      card.appendChild(pick);
      heads.set(r.key, { img, title, sub });

      const fields = document.createElement("div");
      fields.className = "setup-fields dialog-grid three";
      if (!r.detected && !r.id) {
        const banks = [["", "Choose…"], ...Settings.banks.map((b) => [b.id, b.name]), ["other", "Other…"]];
        fields.append(field("Bank", input(r, "bank", { tag: "select", options: banks })));
        if (r.bank === "other") fields.append(field("Bank name", input(r, "bankName", { type: "text" })));
      }
      fields.append(
        field("Card name", input(r, "name", { type: "text", placeholder: "e.g. Atlas" })),
        field("Last digits", input(r, "digits", { type: "text", inputmode: "numeric", maxlength: "6", placeholder: "4–6 digits" })),
        field("Annual fee ₹", input(r, "annualFee", { type: "number", min: "0", step: "1", placeholder: "Before GST · 0 = free" })),
        field("GST %", input(r, "feeTax", { type: "number", min: "0", step: "0.01" })),
        field("Renews in", input(r, "feeMonth", { tag: "select", options: [["", "—"], ...MONTHS.map((m, i) => [String(i + 1), m])] })),
        field("Credit limit ₹", input(r, "limit", { type: "number", min: "0", step: "1", placeholder: "From statements" })),
        field("Statement day", input(r, "statementDay", { type: "number", min: "1", max: "31", placeholder: "From statements" })),
        field("PDF password", input(r, "password", { type: "password", autocomplete: "new-password", placeholder: "Only if not worked out" })),
      );
      card.appendChild(fields);

      if (!r.detected && !r.id) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "pill-btn setup-remove";
        remove.textContent = "Remove";
        remove.addEventListener("click", () => {
          rows = rows.filter((x) => x !== r);
          renderRows();
        });
        fields.appendChild(remove);
      }
      list.appendChild(card);
      renderHead(r);
      updateDayHint(r);
    }
  }

  function renderLocked() {
    const locked = GmailFetch.locked();
    const ul = $("setup-locked-list");
    ul.replaceChildren();
    const names = new Map(Settings.cards().map((c) => [c.id, c.bank + " " + c.name]));
    for (const l of locked) {
      const li = document.createElement("li");
      const head = document.createElement("strong");
      head.textContent = (names.get(l.card) || l.card) + " · " + l.day;
      const hint = document.createElement("span");
      hint.textContent = l.hint || l.subject;
      li.append(head, hint);
      ul.appendChild(li);
    }
    $("setup-locked").hidden = !locked.length;
  }

  const numOrNull = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  async function save(ev) {
    ev.preventDefault();
    const err = (text) => {
      $("setup-error").textContent = text;
      return false;
    };
    const picked = rows.filter((r) => r.checked);
    if (!picked.length) return err("Tick at least one card.");
    for (const r of picked) {
      if (!r.bank) return err("Choose the bank for each ticked card.");
      if (r.bank === "other" && !String(r.bankName).trim()) return err("Type the bank name for cards from other banks.");
      if (needsDay(r)) return err((bankLabel(r) + " " + (r.name || "")).trim() + ": add the statement day — there are no statements in Gmail to read it from.");
      const day = Number(r.statementDay);
      if (String(r.statementDay ?? "").trim() && !(Number.isInteger(day) && day >= 1 && day <= 31)) return err("Statement day must be 1–31.");
    }
    const byBank = new Map();
    for (const r of picked) byBank.set(r.bank + (r.bankName || ""), [...(byBank.get(r.bank + (r.bankName || "")) || []), r]);
    for (const group of byBank.values()) {
      const digits = group.map((r) => String(r.digits).replace(/\D/g, "").slice(-4));
      if (group.length > 1 && (digits.some((d) => d.length < 4) || new Set(digits).size !== digits.length)) {
        return err("Two " + bankLabel(group[0]) + " cards: add different last digits to each so their emails can be told apart.");
      }
    }
    const taken = new Set(picked.filter((r) => r.id).map((r) => r.id));
    const cards = picked.map((r) => {
      let id = r.id;
      if (!id) {
        const base = r.bank + "-" + (String(r.digits).replace(/\D/g, "").slice(-4) || slug(r.name) || "card");
        id = base;
        for (let i = 2; taken.has(id); i++) id = base + "-" + i;
        taken.add(id);
      }
      const card = {
        id,
        bank: r.bank,
        name: String(r.name).trim() || bankLabel(r),
        digits: String(r.digits).replace(/\D/g, ""),
        annualFee: numOrNull(r.annualFee),
        feeTax: numOrNull(r.feeTax),
        feeMonth: numOrNull(r.feeMonth),
        limit: numOrNull(r.limit),
        statementDay: numOrNull(r.statementDay),
        password: r.password || "",
      };
      if (r.bank === "other") card.bankName = String(r.bankName).trim();
      return card;
    });
    Settings.save({
      profile: { name: form.elements.name.value.trim(), dob: form.elements.dob.value, mobile: form.elements.mobile.value.replace(/\D/g, "") },
      cards,
    });
    $("setup-save").disabled = true;
    $("setup-error").textContent = "";
    scanStatus("Saving to Google Drive…");
    try {
      if (GmailFetch.ready()) await Settings.push();
    } catch {
      /* kept in this browser; sent to Drive on the next Refresh */
    }
    reload();
  }

  form.addEventListener("submit", save);
  $("setup-scan").addEventListener("click", scan);
  $("setup-add").addEventListener("click", () => {
    rows.push(newRow({ checked: true }));
    renderRows();
  });
  $("setup-cancel").addEventListener("click", hide);
  $("setup-switch").addEventListener("click", () => GmailFetch.connect());
  // Signs out, revokes the app's access to the Google account and removes everything it stored in this browser;
  // optionally deletes the setup from Drive too.
  $("setup-disconnect").addEventListener("click", async () => {
    if (!confirm("Disconnect?\n\nThis signs out, removes this app's access to your Google account and deletes all its data from this browser.")) return;
    const drive =
      Settings.hasCards() &&
      GmailFetch.ready() &&
      confirm("Also delete your saved setup from Google Drive?\n\nOK deletes it. Cancel keeps it, so connecting again brings your cards back.");
    $("setup-disconnect").disabled = true;
    if (drive) {
      try {
        await Settings.deleteRemote();
      } catch {
        /* still disconnects; the Drive copy stays */
      }
    }
    await GmailFetch.disconnect();
    reload();
  });
  $("gate-connect").addEventListener("click", () => {
    $("gate-status").textContent = "";
    const acct = GmailFetch.account();
    if (acct && Settings.hasCards()) GmailFetch.signIn(acct);
    else GmailFetch.connect();
  });
  $("gate-other").addEventListener("click", () => {
    $("gate-status").textContent = "";
    GmailFetch.connect();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && editing && !gate.hidden) hide();
  });

  // On page load: the app stays covered until you've signed in (the sign-in isn't kept between visits).
  function init() {
    if (!GmailFetch.available()) {
      show("unavailable");
      return;
    }
    const acct = GmailFetch.account();
    const returning = !!acct && Settings.hasCards();
    $("gate-connect-text").textContent = returning ? "Continue as " + acct : "Connect Google";
    $("gate-other").hidden = !returning;
    show("connect");
  }

  window.Setup = { init, open: () => open(true), onConnected, onStatus, reload };
})();
