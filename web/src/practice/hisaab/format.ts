// Display helpers for Hisaab: Indian digit grouping, amounts in words (for the
// printed invoice), dates and GST state codes. Pure functions, no Intl, so the
// output is the same in every browser and in Node checks.

/** "12,500.00", "1,25,000.00": the last three digits, then groups of two (lakh, crore). */
export function formatAmount(value: number, fractionDigits = 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  const negative = safe < 0;
  const [whole, fraction] = Math.abs(safe).toFixed(fractionDigits).split(".");
  const lastThree = whole.slice(-3);
  const rest = whole.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${lastThree}` : lastThree;
  return `${negative ? "-" : ""}${grouped}${fraction ? `.${fraction}` : ""}`;
}

/** "₹12,500.00" */
export function formatRupees(value: number): string {
  const text = formatAmount(value);
  return text.startsWith("-") ? `-₹${text.slice(1)}` : `₹${text}`;
}

/** A quantity without trailing zeros: 10, 2.5, 0.125. */
export function formatQty(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return String(Math.round(value * 1000) / 1000);
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  const ones = ONES[n % 10];
  return ones ? `${TENS[Math.floor(n / 10)]}-${ones}` : TENS[Math.floor(n / 10)];
}

function belowThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

/** Indian-system words for a whole number: 13125 -> "Thirteen Thousand One Hundred Twenty-Five". */
function integerInWords(n: number): string {
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor(n / 100_000) % 100;
  const thousand = Math.floor(n / 1000) % 100;
  const rest = n % 1000;
  return [
    crore ? `${integerInWords(crore)} Crore` : "",
    lakh ? `${belowHundred(lakh)} Lakh` : "",
    thousand ? `${belowHundred(thousand)} Thousand` : "",
    rest ? belowThousand(rest) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** "Rupees Thirteen Thousand One Hundred Twenty-Five Only", as printed on a tax invoice. */
export function rupeesInWords(amount: number): string {
  const safe = Math.abs(Number.isFinite(amount) ? amount : 0);
  const rupees = Math.floor(safe);
  const paise = Math.round((safe - rupees) * 100);
  const paisePart = paise > 0 ? ` and ${belowHundred(paise)} Paise` : "";
  return `Rupees ${integerInWords(rupees)}${paisePart} Only`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "30 Nov 2026" */
export function formatDate(date: Date): string {
  return `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** "Mon, 30 Nov 2026" */
export function formatLongDate(date: Date): string {
  return `${WEEKDAYS[date.getDay()]}, ${formatDate(date)}`;
}

/** Indian financial year (April to March): 30 Nov 2026 -> "2026-27". */
export function financialYear(date: Date): string {
  const start = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** GST state codes (the first two digits of a GSTIN) for the states in HISAAB_STATES. */
export const GST_STATE_CODES: Record<string, string> = {
  Karnataka: "29",
  Maharashtra: "27",
  "Tamil Nadu": "33",
  Kerala: "32",
  Telangana: "36",
  Delhi: "07",
};

/** "Karnataka (29)" */
export function stateWithCode(state: string | null): string {
  if (!state) return "—";
  const code = GST_STATE_CODES[state];
  return code ? `${state} (${code})` : state;
}
