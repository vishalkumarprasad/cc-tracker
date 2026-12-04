/*
 * Catalog used by setup — not the list of cards shown. Which cards you track (and their details) is chosen on the
 * setup screen and saved in your Google account (see settings.js).
 *
 * BANKS: card issuers the app recognises in Gmail.
 *   id        stable key
 *   name      shown as the card's bank
 *   aliases   other names that appear in subjects / sender names
 *   senders   email domains the bank writes from; subdomains match too (alerts@mail.axisbank.com)
 *   accent    colour for generated card pictures and highlights
 *   dueDays   usual days from statement to payment due date (used until a statement shows the real one)
 *
 * CARD_PRESETS: known cards with a picture and defaults. A card set up with the same bank and name uses them.
 *   image     picture in ./images (PNG with transparent rounded corners looks best)
 *   holder    where the cardholder text (CARD_HOLDER) is printed on the picture: x/y are the text's top-left
 *             corner as a % of the card (use `right` instead of `x` to anchor it from the right edge), color
 *   limit, annualFee (₹ before tax; 0 = lifetime free), feeTax (%), feeMonth (renewal month 1–12),
 *   statementDay (1–31): defaults for setup; limit and statement day are replaced by what statements show.
 */
window.CARD_HOLDER = "V K P";

window.BANKS = [
  { id: "axis", name: "Axis", aliases: ["Axis Bank"], senders: ["axisbank.com", "axis.bank.in"], accent: "#97144d", dueDays: 18 },
  { id: "hdfc", name: "HDFC", aliases: ["HDFC Bank"], senders: ["hdfcbank.net", "hdfcbank.com", "hdfc.bank.in"], accent: "#004c8f", dueDays: 20 },
  { id: "icici", name: "ICICI", aliases: ["ICICI Bank"], senders: ["icicibank.com", "icici.bank.in"], accent: "#1f3fbf", dueDays: 18 },
  { id: "sbi", name: "SBI Card", aliases: ["SBI"], senders: ["sbicard.com", "sbicard.bank.in"], accent: "#1a4b8c", dueDays: 20 },
  { id: "hsbc", name: "HSBC", aliases: [], senders: ["hsbc.co.in", "hsbc.bank.in"], accent: "#a7adb7", dueDays: 20 },
  { id: "kotak", name: "Kotak", aliases: ["Kotak Mahindra"], senders: ["kotak.com", "kotak.bank.in"], accent: "#ed1c24", dueDays: 20 },
  { id: "amex", name: "Amex", aliases: ["American Express"], senders: ["americanexpress.com", "aexp.com"], accent: "#016fd0", dueDays: 20 },
  { id: "sc", name: "Standard Chartered", aliases: ["StanChart", "SC Bank"], senders: ["sc.com"], accent: "#0473ea", dueDays: 20 },
  { id: "indusind", name: "IndusInd", aliases: ["IndusInd Bank"], senders: ["indusind.com", "indusind.bank.in"], accent: "#8b1d41", dueDays: 20 },
  { id: "yes", name: "YES Bank", aliases: ["YES"], senders: ["yesbank.in", "yes.bank.in"], accent: "#0b4ea2", dueDays: 20 },
  { id: "idfc", name: "IDFC FIRST", aliases: ["IDFC FIRST Bank", "IDFC"], senders: ["idfcfirstbank.com", "idfcfirst.bank.in"], accent: "#9c1d27", dueDays: 20 },
  { id: "au", name: "AU", aliases: ["AU Small Finance Bank", "AU Bank"], senders: ["aubank.in", "au.bank.in"], accent: "#6d2077", dueDays: 20 },
  { id: "rbl", name: "RBL", aliases: ["RBL Bank"], senders: ["rblbank.com", "rbl.bank.in"], accent: "#21409a", dueDays: 20 },
  { id: "bob", name: "BOBCARD", aliases: ["Bank of Baroda", "BOB"], senders: ["bobcard.co.in", "bobfinancial.com"], accent: "#f15a22", dueDays: 20 },
  { id: "federal", name: "Federal", aliases: ["Federal Bank"], senders: ["federalbank.co.in", "federal.bank.in"], accent: "#1c3f94", dueDays: 20 },
  { id: "onecard", name: "OneCard", aliases: [], senders: ["getonecard.app"], accent: "#2b2b2b", dueDays: 18 },
  { id: "slice", name: "Slice", aliases: [], senders: ["sliceit.com", "slice.bank.in"], accent: "#ff1493", dueDays: 15 },
];

window.CARD_PRESETS = [
  {
    bank: "axis",
    name: "Atlas",
    image: "images/axis-atlas.png",
    accent: "#97144d",
    holder: { x: "8%", y: "78%", color: "#e9e9ec" },
    limit: 671000,
    annualFee: 5000,
    feeTax: 18,
    feeMonth: 2,
    statementDay: 15,
  },
  {
    bank: "hsbc",
    name: "TravelOne",
    image: "images/hsbc-travelone.png",
    accent: "#a7adb7",
    holder: { x: "10%", y: "84%", color: "#d9d9de" },
    limit: 1080000,
    annualFee: 5000,
    feeTax: 18,
    feeMonth: 10,
    statementDay: 26,
  },
  {
    bank: "slice",
    name: "Super",
    image: "images/slice.png",
    accent: "#ff1493",
    holder: { x: "13%", y: "84%", color: "#ffffff" },
    limit: 221000,
    annualFee: 0,
    feeTax: 0,
    feeMonth: null,
    statementDay: 14,
  },
  {
    bank: "icici",
    name: "Sapphiro",
    image: "images/icici-sapphiro.png",
    accent: "#1f3fbf",
    holder: { right: "7%", y: "80%", color: "#f2f4ff" },
    limit: 500000,
    annualFee: 0,
    feeTax: 0,
    feeMonth: null,
    statementDay: 14,
  },
  {
    bank: "hdfc",
    name: "Marriott Bonvoy",
    image: "images/hdfc-marriott-bonvoy.png",
    accent: "#b08d57",
    holder: { x: "6%", y: "76%", color: "#c9a96a" },
    limit: 300000,
    annualFee: 3500,
    feeTax: 18,
    feeMonth: 2,
    statementDay: 14,
  },
];
