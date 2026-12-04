/*
 * The cards the app knows about — fixed facts only. Setup shows the ones with statements in Gmail; everything
 * personal (annual fee, renewal month, and what statements show: credit limit, statement day, days to pay, last 4
 * digits) is asked or read during setup and saved in your Google Drive.
 * To add a card, add an entry (and its picture in ./images); to remove one, delete its entry.
 *
 *   id        unique and stable — saved data is keyed by it
 *   bank      shown above the name (e.g. "Axis" + "Atlas")
 *   name      card name
 *   image     picture in ./images (PNG with transparent rounded corners looks best)
 *   accent    highlight colour
 *   holder    where the cardholder text (CARD_HOLDER) is printed on the picture: x/y are the text's top-left
 *             corner as a % of the card (use `right` instead of `x` to anchor it from the right edge), color
 *   senders   email domains the bank writes from; subdomains match too (alerts@mail.axisbank.com). Only emails
 *             that Gmail confirms (DKIM/DMARC) really come from one of these are used.
 *   password  how the statement PDF password is built; several are tried in order. Parts joined with "+":
 *               NAME4  first 4 letters of the name on the card, in CAPITALS (name4 = lowercase)
 *               DDMM, DDMMYY, DDMMYYYY  date of birth
 *               CARD6  last 6 digits of the card number (CARD4 = last 4)
 *               MOBILE4  last 4 digits of the registered mobile (MOBILE10 = all of it)
 *             Setup asks only for the details these need.
 */
window.CARD_HOLDER = "V K P";

window.CARDS = [
  {
    id: "axis-atlas",
    bank: "Axis",
    name: "Atlas",
    image: "images/axis-atlas.png",
    accent: "#97144d",
    holder: { x: "8%", y: "78%", color: "#e9e9ec" },
    senders: ["axisbank.com", "axis.bank.in"],
    password: ["NAME4+DDMM"],
  },
  {
    id: "hsbc-travelone",
    bank: "HSBC",
    name: "TravelOne",
    image: "images/hsbc-travelone.png",
    accent: "#a7adb7",
    holder: { x: "10%", y: "84%", color: "#d9d9de" },
    senders: ["hsbc.co.in", "hsbc.bank.in"],
    password: ["DDMMYY+CARD6"],
  },
  {
    id: "slice",
    bank: "Slice",
    name: "Super",
    image: "images/slice.png",
    accent: "#ff1493",
    holder: { x: "13%", y: "84%", color: "#ffffff" },
    senders: ["sliceit.com", "slice.bank.in"],
    // Statements aren't password-protected.
    password: [],
  },
  {
    id: "icici-sapphiro",
    bank: "ICICI",
    name: "Sapphiro",
    image: "images/icici-sapphiro.png",
    accent: "#1f3fbf",
    holder: { right: "7%", y: "80%", color: "#f2f4ff" },
    senders: ["icicibank.com", "icici.bank.in"],
    password: ["name4+DDMM"],
  },
  {
    id: "hdfc-marriott-bonvoy",
    bank: "HDFC",
    name: "Marriott Bonvoy",
    image: "images/hdfc-marriott-bonvoy.png",
    accent: "#b08d57",
    holder: { x: "6%", y: "76%", color: "#c9a96a" },
    senders: ["hdfcbank.net", "hdfcbank.com", "hdfc.bank.in"],
    password: ["NAME4+DDMM"],
  },
];
