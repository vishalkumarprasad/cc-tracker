/*
 * Connect + setup screen, shown only until a setup exists.
 *
 * First visit: a gate over the greyed-out app offers "Connect Google". After connecting, the setup saved in that
 * account's Drive is restored; if there is none, Gmail is scanned for the cards in cards.js and the setup form opens:
 * tick the cards to track, enter their annual fee (and renewal month when there is one) and the details their
 * statement password needs (cards.js `password`). Saving stores it (settings.js), reads your emails — which adds
 * what the statements show (credit limit, statement day, ...) to the setup — and reloads with just those cards.
 * After that the app opens straight away; Refresh signs in when needed and Log out removes everything.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const gate = $("gate");
  const form = $("setup-form");
  const list = $("setup-cards");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const PROFILE = { name: "Name on card", dob: "Date of birth", mobile: "Mobile" };

  let rows = [];
  let scanning = false;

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

  // The sign-in doesn't survive a reload, so read the emails for the (new) card list first, then reload to show it.
  async function refreshThenReload() {
    Settings.markLoaded();
    try {
      await GmailFetch.refresh();
      await Settings.flush();
    } catch {
      /* reload anyway; the next Refresh retries */
    } finally {
      reload();
    }
  }

  // Status from gmail.js: progress while saving / restoring, errors during connect.
  function onStatus(s) {
    if (gate.hidden) return;
    if (!form.hidden) {
      if (s.state === "running") scanStatus(s.text);
      return;
    }
    if (gate.dataset.step === "loading") {
      if (s.state === "running") $("gate-loading").textContent = s.text;
      return;
    }
    if (s.state === "error") {
      $("gate-status").textContent = s.text;
      show("connect");
    } else if (s.state === "running") {
      $("gate-status").textContent = s.text;
    }
  }

  // After Google sign-in: restore the setup from Drive (or start a new one); with a setup, refresh.
  async function onConnected(email) {
    if (Settings.account() && Settings.account() !== email) Settings.reset(email);
    else Settings.setAccount(email);
    const had = Settings.hasCards();
    if (!had) loading("Looking for your saved setup in " + email + "'s Google Drive…");
    try {
      await Settings.sync();
      if (Settings.hasCards()) {
        if (!had || Settings.cardsChangedSinceLoad()) {
          loading("Reading your card emails…");
          await refreshThenReload();
        } else {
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
    open();
  }

  /* ---------- Setup form ---------- */

  function open() {
    rows = [];
    const old = Settings.legacy() || {};
    for (const key of Object.keys(PROFILE)) form.elements[key].value = old[key] || "";
    $("setup-account").textContent = "Connected as " + GmailFetch.account();
    $("setup-error").textContent = "";
    $("gate-status").textContent = "";
    renderRows();
    show("setup");
    scan();
  }

  function scanStatus(text) {
    $("setup-scan-status").textContent = text;
  }

  async function scan() {
    if (scanning) return;
    scanning = true;
    $("setup-scan").disabled = true;
    $("setup-save").disabled = true;
    scanStatus("Looking for your cards in Gmail…");
    try {
      const found = await GmailFetch.detect((done, total) => scanStatus("Looking for your cards in Gmail… " + done + "/" + total));
      // Only cards with at least one statement can be tracked (their details come from statements).
      rows = found.filter((f) => f.statements > 0).map((f) => {
        const card = Settings.known.find((k) => k.id === f.id);
        const prev = rows.find((r) => r.id === f.id);
        return Object.assign({ checked: false, annualFee: "", feeMonth: "", digits: "" }, prev, {
          id: f.id,
          card,
          count: f.count,
          statements: f.statements,
          needs: GmailFetch.patternNeeds(card),
        });
      });
      scanStatus(
        rows.length
          ? rows.length + " of your cards have statements in the last 3 months — tick the ones to track."
          : "No statements from your cards in the last 3 months.",
      );
    } catch (err) {
      scanStatus((err && err.message) || "Couldn't scan Gmail");
    } finally {
      scanning = false;
      $("setup-scan").disabled = false;
      $("setup-save").disabled = !rows.length;
      renderRows();
    }
  }

  const cardNeed = (r) => (r.needs || []).find((n) => n.type === "card") || null;

  // Details the ticked cards' statement emails say open their PDFs.
  function required() {
    const need = new Set();
    for (const r of rows) if (r.checked) for (const n of r.needs || []) need.add(n.type);
    return need;
  }

  // Only the details the ticked cards' statement passwords need are asked.
  function updateRequired() {
    const need = required();
    for (const el of form.querySelectorAll("[data-need]")) el.hidden = !need.has(el.dataset.need);
    $("setup-profile").hidden = ![...need].some((k) => k in PROFILE);
  }

  function field(labelText, input, isRequired) {
    const label = document.createElement("label");
    label.className = "dfield";
    const span = document.createElement("span");
    span.className = "label";
    span.textContent = labelText;
    if (isRequired) {
      const star = document.createElement("span");
      star.className = "req";
      star.textContent = " *";
      span.appendChild(star);
    }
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
    el.addEventListener("input", () => (row[key] = el.value));
    return el;
  }

  function renderRows() {
    list.replaceChildren();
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
        updateRequired();
      });
      const img = document.createElement("img");
      img.className = "setup-thumb";
      img.alt = "";
      img.src = r.card.image;
      const text = document.createElement("span");
      text.className = "setup-title";
      const title = document.createElement("strong");
      title.textContent = r.card.bank + " " + r.card.name;
      const sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent =
        r.count + " email" + (r.count === 1 ? "" : "s") + (r.statements ? " · " + r.statements + " statement" + (r.statements === 1 ? "" : "s") : " · no statements");
      text.append(title, sub);
      pick.append(box, img, text);
      card.appendChild(pick);

      const fields = document.createElement("div");
      fields.className = "setup-fields dialog-grid three";
      const fee = input(r, "annualFee", { type: "number", min: "0", step: "1", placeholder: "0 if free" });
      const renews = field("Renews in", input(r, "feeMonth", { tag: "select", options: [["", "Choose…"], ...MONTHS.map((m, i) => [String(i + 1), m])] }), true);
      // The renewal month only matters for a card with a fee.
      const showRenews = () => (renews.hidden = !(Number(r.annualFee) > 0));
      fee.addEventListener("input", showRenews);
      showRenews();
      fields.append(field("Annual fee ₹ (+18% GST)", fee, true), renews);
      const need = cardNeed(r);
      if (need) {
        fields.append(field("Last " + need.n + " digits of card", input(r, "digits", { type: "text", inputmode: "numeric", maxlength: String(need.n) }), true));
      }
      card.appendChild(fields);
      list.appendChild(card);
    }
    updateRequired();
  }

  const numOrNull = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

  async function save(ev) {
    ev.preventDefault();
    const err = (text) => {
      $("setup-error").textContent = text;
    };
    const picked = rows.filter((r) => r.checked);
    if (!picked.length) return err("Tick at least one card.");
    for (const r of picked) {
      const name = r.card.bank + " " + r.card.name;
      if (String(r.annualFee).trim() === "" || !(Number(r.annualFee) >= 0)) return err(name + ": enter the annual fee (0 if it's free).");
      if (Number(r.annualFee) > 0 && !r.feeMonth) return err(name + ": choose the month the fee renews.");
      const need = cardNeed(r);
      if (need && String(r.digits).replace(/\D/g, "").length !== need.n) {
        return err(r.card.bank + " " + r.card.name + ": enter the last " + need.n + " digits of the card — its statements need them to open.");
      }
    }
    const profile = {};
    for (const key of Object.keys(PROFILE)) profile[key] = form.elements[key].value.trim();
    profile.mobile = profile.mobile.replace(/\D/g, "");
    for (const key of required()) {
      if (key in PROFILE && !profile[key]) return err(PROFILE[key] + " is needed to open your statements.");
    }
    const cards = picked.map((r) => {
      const fee = numOrNull(r.annualFee);
      const c = { id: r.id, annualFee: fee, feeMonth: fee ? numOrNull(r.feeMonth) : null };
      if (cardNeed(r)) c.digits = String(r.digits).replace(/\D/g, "");
      return c;
    });
    Settings.save({ profile, cards });
    $("setup-save").disabled = true;
    err("");
    scanStatus("Saving to Google Drive…");
    try {
      if (GmailFetch.ready()) await Settings.push();
    } catch {
      /* kept in this browser; sent to Drive on the next Refresh */
    }
    scanStatus("Reading your card emails…");
    await refreshThenReload();
  }

  /* ---------- Log out ---------- */

  // Signs out, revokes the app's access to the Google account and removes everything it stored in this browser;
  // optionally deletes the setup from Drive too (then the next login starts a fresh setup). Revoking needs a
  // sign-in, so Google may flash its popup first; if that's cancelled, the browser data is still removed.
  async function logout() {
    if (!confirm("Log out?\n\nThis removes all of this app's data from this browser and its access to your Google account. Your setup stays in Google Drive, so logging in again brings it back.")) return;
    const drive = confirm("Also delete your saved setup from Google Drive?\n\nOK deletes it (you'll set up your cards again next time). Cancel keeps it.");
    try {
      await GmailFetch.withToken(() => (drive ? Settings.deleteRemote() : null));
    } catch {
      /* not signed in or Drive unavailable: still log out here */
    }
    await GmailFetch.disconnect();
    reload();
  }

  form.addEventListener("submit", save);
  $("setup-scan").addEventListener("click", scan);
  $("setup-switch").addEventListener("click", () => GmailFetch.connect());
  $("gate-connect").addEventListener("click", () => {
    $("gate-status").textContent = "";
    GmailFetch.connect();
  });

  // Saved data shows straight away; without a setup the app stays covered until you connect.
  function init() {
    if (Settings.hasCards()) return;
    show(GmailFetch.available() ? "connect" : "unavailable");
  }

  window.Setup = { init, onConnected, onStatus, reload, refreshThenReload, logout };
})();
