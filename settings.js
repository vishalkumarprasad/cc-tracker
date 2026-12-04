/*
 * Your setup: which of the cards in cards.js you track, their annual fee and renewal month, what their statements
 * show (credit limit, statement day, days to pay, last 4 digits — updated by every Refresh), the details needed to
 * open password-protected statements, and Paid toggles.
 * Kept in this browser and in a hidden app-only file in the connected Google account's Drive (appDataFolder,
 * scope drive.appdata — the app can't see anything else in Drive), so connecting on another device restores it.
 *
 * { v, account, updatedAt, profile: { name, dob, mobile },
 *   cards: [{ id, annualFee, feeMonth, digits?, limit?, statementDay?, dueDays?, last4?, lastStatement?, staleAck? }]
 *     id from cards.js; digits only when a statement password needs them; limit … lastStatement read from statements
 *   paid: { "YYYY-MM": { cardId: { paid, updatedAt } } } }
 *
 * Profile and cards are replaced as a whole by the newer copy; Paid toggles merge one by one (newest wins).
 */
(function () {
  "use strict";

  const KEY = "vkp-cc-tracker:settings";
  const LEARNED_KEY = "vkp-cc-tracker:learned";
  const FILE = "vkp-cc-tracker-settings.json";
  const DRIVE = "https://www.googleapis.com/drive/v3";
  const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
  const CARDS = Array.isArray(window.CARDS) ? window.CARDS : [];
  const GST = 18;
  // Read from statements and kept with the setup. lastStatement = date of the newest statement seen; staleAck =
  // the lastStatement you confirmed a card isn't closed at (so it isn't asked again).
  const FACTS = ["limit", "statementDay", "dueDays", "last4", "lastStatement", "staleAck"];
  const TEXT_FACTS = new Set(["last4", "lastStatement", "staleAck"]);

  function empty(account) {
    return { v: 1, account: account || "", updatedAt: 0, profile: { name: "", dob: "", mobile: "" }, cards: [], paid: {}, dirty: false };
  }

  function read() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && typeof s === "object" && Array.isArray(s.cards)) return Object.assign(empty(), s, { cards: s.cards.map(normalise).filter(Boolean) });
    } catch {
      /* fall through */
    }
    return empty();
  }

  let settings = read();
  // The card list this page was built with; a different one (edited on another device) needs a reload.
  let loadedCards = JSON.stringify(settings.cards);

  function write() {
    localStorage.setItem(KEY, JSON.stringify(settings));
  }

  // Unlock details from an older version: name, DOB and mobile pre-fill setup.
  const LEGACY_KEY = "vkp-cc-tracker:unlock";
  const LEGACY_KEPT = "vkp-cc-tracker:legacy-unlock";
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_KEY));
    if (old && typeof old === "object") {
      localStorage.setItem(LEGACY_KEPT, JSON.stringify({ name: old.name || "", dob: old.dob || "", mobile: old.mobile || "" }));
    }
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* unreadable: nothing to keep */
  }

  function legacy() {
    try {
      return JSON.parse(localStorage.getItem(LEGACY_KEPT)) || null;
    } catch {
      return null;
    }
  }

  /* ---------- Cards (cards.js) ---------- */

  // Function declarations (hoisted): read() uses them while the module is loading.
  function known(id) {
    return CARDS.find((c) => c.id === id) || null;
  }

  function num(v) {
    return v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  }

  // A saved card in the current shape; cards saved by an earlier version ({ bank: "axis", ... }) map by bank.
  function normalise(c) {
    if (!c || typeof c !== "object") return null;
    const base = known(c.id) || CARDS.find((k) => c.bank && (k.id === c.bank || k.id.startsWith(c.bank + "-")));
    if (!base) return null;
    const out = { id: base.id, annualFee: num(c.annualFee), feeMonth: num(c.feeMonth) };
    if (c.digits) out.digits = String(c.digits);
    for (const k of FACTS) if (c[k] !== undefined && c[k] !== null && c[k] !== "") out[k] = TEXT_FACTS.has(k) ? String(c[k]) : num(c[k]);
    return out;
  }

  // A tracked card with everything the app needs: cards.js details plus the fee and renewal month from setup.
  function resolve(c) {
    const base = known(c.id);
    if (!base) return null;
    const annualFee = num(c.annualFee);
    return Object.assign({}, base, {
      annualFee,
      feeTax: GST,
      feeMonth: annualFee ? num(c.feeMonth) : null,
      digits: String(c.digits || ""),
      limit: num(c.limit),
      statementDay: num(c.statementDay),
      dueDays: num(c.dueDays),
      last4: c.last4 ? String(c.last4) : "",
      lastStatement: c.lastStatement || "",
      staleAck: c.staleAck || "",
    });
  }

  /* ---------- Reading ---------- */

  // Tracked cards in cards.js order; ones no longer in cards.js are skipped.
  function cards() {
    return CARDS.map((k) => settings.cards.find((c) => c.id === k.id)).filter(Boolean).map(resolve);
  }

  function unlock() {
    const learned = readLearned();
    const out = { name: settings.profile.name || "", dob: settings.profile.dob || "", mobile: settings.profile.mobile || "", cards: {} };
    for (const c of settings.cards) out.cards[c.id] = { digits: String(c.digits || ""), learned: learned[c.id] || "" };
    return out;
  }

  function readLearned() {
    try {
      return JSON.parse(localStorage.getItem(LEARNED_KEY)) || {};
    } catch {
      return {};
    }
  }

  // A password that opened a statement is remembered on this device (it's rebuilt from the details anyway).
  function rememberPassword(id, password) {
    const learned = readLearned();
    if (learned[id] === password) return;
    learned[id] = password;
    localStorage.setItem(LEARNED_KEY, JSON.stringify(learned));
  }

  function paid(month, id) {
    const p = (settings.paid[month] || {})[id];
    return p && typeof p.paid === "boolean" ? p : null;
  }

  /* ---------- Changing ---------- */

  function setPaid(month, id, value) {
    (settings.paid[month] || (settings.paid[month] = {}))[id] = { paid: value, updatedAt: Date.now() };
    settings.dirty = true;
    write();
    schedulePush();
  }

  // What the newest statements show (from a Refresh): saved with the setup and sent to Drive when it changed.
  function updateFacts(id, facts) {
    const c = settings.cards.find((x) => x.id === id);
    if (!c) return;
    let changed = false;
    for (const k of FACTS) {
      const v = facts[k];
      if (v === undefined || v === null || v === "") continue;
      const value = TEXT_FACTS.has(k) ? String(v) : num(v);
      // The newest statement date only moves forward (another device may have seen a later one).
      if (k === "lastStatement" && c[k] && value <= c[k]) continue;
      if (value !== null && c[k] !== value) {
        c[k] = value;
        changed = true;
      }
    }
    if (!changed) return;
    settings.updatedAt = Date.now();
    settings.dirty = true;
    write();
    schedulePush();
  }

  // A card you said is closed: removed from the setup.
  function removeCard(id) {
    settings.cards = settings.cards.filter((c) => c.id !== id);
    settings.updatedAt = Date.now();
    settings.dirty = true;
    write();
  }

  // A card you said isn't closed despite no recent statement: not asked again until a newer statement shows up.
  function ackStale(id) {
    const c = settings.cards.find((x) => x.id === id);
    if (!c) return;
    c.staleAck = c.lastStatement || "";
    settings.updatedAt = Date.now();
    settings.dirty = true;
    write();
    schedulePush();
  }

  // Sends unsaved changes to Drive now (before a reload), if signed in.
  async function flush() {
    clearTimeout(timer);
    if (settings.dirty && window.GmailFetch && GmailFetch.ready()) await push();
  }

  // Saves a new setup (profile + cards) locally; push() sends it to Drive.
  function save(next) {
    settings.profile = Object.assign({ name: "", dob: "", mobile: "" }, next.profile);
    settings.cards = next.cards.map(normalise).filter(Boolean);
    settings.updatedAt = Date.now();
    settings.dirty = true;
    write();
    localStorage.removeItem(LEGACY_KEPT);
  }

  // Another Google account was connected: its setup lives in its own Drive, so start from that.
  function reset(account) {
    settings = empty(account);
    fileId = null;
    clearTimeout(timer);
    localStorage.removeItem(LEARNED_KEY);
    write();
  }

  function setAccount(account) {
    settings.account = account;
    write();
  }

  /* ---------- Drive (appDataFolder) ---------- */

  let fileId = null;
  let timer = null;

  async function api(url, opts) {
    return GmailFetch.api(url, opts);
  }

  async function findFile() {
    const q = encodeURIComponent("name='" + FILE + "' and trashed=false");
    const res = await api(DRIVE + "/files?spaces=appDataFolder&pageSize=1&fields=files(id)&q=" + q);
    const data = await res.json();
    return data.files && data.files[0] ? data.files[0].id : null;
  }

  // Runs fn(fileId); if Drive no longer has that file (deleted, or another account's), looks it up again once.
  async function withFile(fn) {
    if (!fileId) fileId = await findFile();
    try {
      return await fn(fileId);
    } catch (err) {
      if (!err || err.status !== 404 || !fileId) throw err;
      fileId = await findFile();
      return fn(fileId);
    }
  }

  async function pull() {
    return withFile(async (id) => {
      if (!id) return null;
      const res = await api(DRIVE + "/files/" + id + "?alt=media");
      try {
        return await res.json();
      } catch {
        return null;
      }
    });
  }

  function portable(s) {
    return { v: 1, updatedAt: s.updatedAt, profile: s.profile, cards: s.cards, paid: s.paid };
  }

  async function push() {
    const body = JSON.stringify(portable(settings));
    await withFile(async (id) => {
      if (!id) {
        const res = await api(DRIVE + "/files?fields=id", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: FILE, parents: ["appDataFolder"], mimeType: "application/json" }),
        });
        id = fileId = (await res.json()).id;
      }
      await api(UPLOAD + "/files/" + id + "?uploadType=media", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body,
      });
    });
    settings.dirty = false;
    write();
  }

  function merge(local, remote) {
    const out = Object.assign(empty(local.account), local);
    if (remote && Array.isArray(remote.cards) && (Number(remote.updatedAt) || 0) > (Number(local.updatedAt) || 0)) {
      out.profile = Object.assign({ name: "", dob: "", mobile: "" }, remote.profile);
      out.cards = remote.cards.map(normalise).filter(Boolean);
      out.updatedAt = Number(remote.updatedAt) || 0;
    }
    out.paid = JSON.parse(JSON.stringify(local.paid || {}));
    for (const [month, byCard] of Object.entries((remote && remote.paid) || {})) {
      for (const [id, p] of Object.entries(byCard || {})) {
        const cur = (out.paid[month] || {})[id];
        if (p && typeof p.paid === "boolean" && (!cur || (Number(p.updatedAt) || 0) > (Number(cur.updatedAt) || 0))) {
          (out.paid[month] || (out.paid[month] = {}))[id] = p;
        }
      }
    }
    return out;
  }

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // Pull → merge → push. Returns { cardsChanged } so the page can reload with a new card list.
  async function sync() {
    const remote = await pull();
    const before = JSON.stringify(settings.cards);
    const merged = merge(settings, remote);
    const needsPush = !remote || !same(portable(merged), portable(Object.assign(empty(), remote)));
    settings = merged;
    write();
    if (needsPush && (settings.cards.length || settings.dirty)) await push();
    return { cardsChanged: JSON.stringify(settings.cards) !== before };
  }

  // Deletes the setup file from Drive (Disconnect → "also delete from Drive").
  async function deleteRemote() {
    await withFile(async (id) => {
      if (id) await api(DRIVE + "/files/" + id, { method: "DELETE" });
    });
    fileId = null;
  }

  function schedulePush() {
    if (!window.GmailFetch || !GmailFetch.ready()) return;
    clearTimeout(timer);
    timer = setTimeout(() => sync().catch(() => {}), 800);
  }

  window.Settings = {
    known: CARDS,
    get: () => JSON.parse(JSON.stringify(settings)),
    account: () => settings.account,
    hasCards: () => cards().length > 0,
    // True when the saved card list differs from the one this page was built with.
    cardsChangedSinceLoad: () => JSON.stringify(settings.cards) !== loadedCards,
    // Called just before a reload that will pick up the current cards (so a Refresh first doesn't reload early).
    markLoaded: () => (loadedCards = JSON.stringify(settings.cards)),
    legacy,
    cards,
    unlock,
    rememberPassword,
    paid,
    setPaid,
    save,
    reset,
    setAccount,
    sync,
    push,
    flush,
    updateFacts,
    removeCard,
    ackStale,
    deleteRemote,
  };
})();
