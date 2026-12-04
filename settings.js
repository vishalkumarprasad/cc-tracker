/*
 * Your setup: which cards you track, details emails can't provide, PDF unlock details and Paid toggles.
 * Kept in this browser and in a hidden app-only file in the connected Google account's Drive (appDataFolder,
 * scope drive.appdata — the app can't see anything else in Drive), so connecting on another device restores it.
 *
 * { v, account, updatedAt, profile: { name, dob, mobile },
 *   cards: [{ id, bank, bankName?, name, digits, annualFee, feeTax, feeMonth, limit, statementDay, password }],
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
  const BANKS = Array.isArray(window.BANKS) ? window.BANKS : [];
  const PRESETS = Array.isArray(window.CARD_PRESETS) ? window.CARD_PRESETS : [];

  function empty(account) {
    return { v: 1, account: account || "", updatedAt: 0, profile: { name: "", dob: "", mobile: "" }, cards: [], paid: {}, dirty: false };
  }

  function read() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && typeof s === "object" && Array.isArray(s.cards)) return Object.assign(empty(), s);
    } catch {
      /* fall through */
    }
    return empty();
  }

  let settings = read();
  // The card list this page was built with; a different one (edited on another device) needs a reload.
  const loadedCards = JSON.stringify(settings.cards);

  function write() {
    localStorage.setItem(KEY, JSON.stringify(settings));
  }

  /*
   * Unlock details saved by the previous version (name, DOB, mobile, per-card digits and PDF passwords). Kept aside
   * to pre-fill setup: the profile directly, digits/passwords for the card with the same last 4 digits.
   */
  const LEGACY_KEY = "vkp-cc-tracker:unlock";
  const LEGACY_KEPT = "vkp-cc-tracker:legacy-unlock";
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_KEY));
    if (old && typeof old === "object") {
      const cards = Object.values(old.cards || {})
        .filter((c) => c && (c.digits || c.password))
        .map((c) => ({ digits: String(c.digits || ""), password: c.password || "" }));
      localStorage.setItem(LEGACY_KEPT, JSON.stringify({ name: old.name || "", dob: old.dob || "", mobile: old.mobile || "", cards }));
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

  /* ---------- Catalog ---------- */

  const bankById = (id) => BANKS.find((b) => b.id === id) || null;
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

  function presetFor(bankId, name) {
    return PRESETS.find((p) => p.bank === bankId && norm(p.name) === norm(name)) || null;
  }

  const num = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  // A plain card picture for cards without a preset image.
  function cardImage(bankName, name, accent, digits) {
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    const font = "Helvetica, Arial, sans-serif";
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="856" height="540" viewBox="0 0 856 540">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + esc(accent) + '"/>' +
      '<stop offset="1" stop-color="#10151c"/></linearGradient></defs>' +
      '<rect width="856" height="540" rx="38" fill="url(#g)"/>' +
      '<rect x="64" y="206" width="100" height="76" rx="14" fill="#d8c17c" opacity="0.92"/>' +
      '<text x="64" y="104" font-family="' + font + '" font-size="44" font-weight="700" fill="#fff">' + esc(bankName) + "</text>" +
      '<text x="64" y="152" font-family="' + font + '" font-size="30" fill="#fff" opacity="0.82">' + esc(name) + "</text>" +
      (digits ? '<text x="792" y="262" text-anchor="end" font-family="Menlo, monospace" font-size="36" fill="#fff" opacity="0.85">•••• ' + esc(String(digits).slice(-4)) + "</text>" : "") +
      "</svg>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // A saved card plus everything the app needs to show and match it (bank, picture, sender domains, ...).
  function resolve(c) {
    const bank = bankById(c.bank) || { id: "other", name: c.bankName || "Card", senders: [], accent: "#5b6b7d", dueDays: 18 };
    const preset = presetFor(bank.id, c.name);
    const accent = (preset && preset.accent) || bank.accent || "#5b6b7d";
    return {
      id: c.id,
      bankId: bank.id,
      bank: bank.name,
      senders: bank.senders || [],
      name: c.name || bank.name,
      image: preset ? preset.image : cardImage(bank.name, c.name || "", accent, c.digits),
      holder: preset ? preset.holder : { x: "7.5%", y: "78%", color: "#ffffff" },
      accent,
      digits: String(c.digits || ""),
      annualFee: num(c.annualFee),
      feeTax: num(c.feeTax),
      feeMonth: num(c.feeMonth),
      limit: num(c.limit),
      statementDay: num(c.statementDay),
      dueDays: bank.dueDays || 18,
    };
  }

  /* ---------- Reading ---------- */

  function cards() {
    return settings.cards.map(resolve);
  }

  function unlock() {
    const learned = readLearned();
    const out = { name: settings.profile.name || "", dob: settings.profile.dob || "", mobile: settings.profile.mobile || "", cards: {} };
    for (const c of settings.cards) out.cards[c.id] = { digits: String(c.digits || ""), password: c.password || "", learned: learned[c.id] || "" };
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

  // Saves a new setup (profile + cards) locally; push() sends it to Drive.
  function save(next) {
    settings.profile = Object.assign({ name: "", dob: "", mobile: "" }, next.profile);
    settings.cards = next.cards;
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
      out.cards = remote.cards;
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
    banks: BANKS,
    presets: PRESETS,
    bankById,
    presetFor,
    cardImage,
    get: () => JSON.parse(JSON.stringify(settings)),
    account: () => settings.account,
    hasCards: () => settings.cards.length > 0,
    // True when the saved card list differs from the one this page was built with.
    cardsChangedSinceLoad: () => JSON.stringify(settings.cards) !== loadedCards,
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
    deleteRemote,
  };
})();
