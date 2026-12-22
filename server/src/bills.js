// Adds a bill to the Transactions tab. Only owners reach this code.
import { appendRow, readRanges } from "./google.js";
import { Problem } from "./problem.js";

const LLC = "LLC account";
const DAY = 86400000;
const TRANSACTIONS = "Transactions!A1:Z";
const NEEDED = ["ID", "Date", "Year", "Type", "Category", "Payee", "Amount", "Paid by", "Counts toward", "Check or ref", "Memo", "Status", "Entered by"];
const text = value => String(value ?? "").replace(/\s+/g, " ").trim();
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
const cents = value => Math.round(Number(String(value).replace(/[$,\s]/g, "")) * 100);

/** The choices the form offers: categories from the Settings tab, and the owners listed for the newest year of dues. */
export function billChoices(settings, dues) {
  const start = settings.findIndex(r => r.includes("Category") && r.includes("Paid by"));
  if (start < 0) throw new Problem("settings-lists");
  const column = settings[start].indexOf("Category");
  const categories = settings.slice(start + 1).map(r => text(r[column])).filter(c => c && c !== "Other income");
  const newest = dues.map(d => d.Year).sort().at(-1);
  return { categories, paidBy: [LLC, ...dues.filter(d => d.Year === newest).map(d => d.Owner)] };
}

/** Checks what was typed. Returns { bill } or { problem }, a sentence for the person who typed it. */
export function checkBill(input, choices, now = Date.now()) {
  const amount = cents(input.amount || NaN) / 100;
  const time = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? Date.parse(input.date + "T00:00:00Z") : NaN;
  const bill = {
    time, amount, date: input.date, payee: text(input.payee), category: input.category, paidBy: input.paidBy,
    check: text(input.check), note: text(input.note)
  };
  if (isNaN(time) || new Date(time).toISOString().slice(0, 10) !== input.date) return { problem: "Enter the date of the bill." };
  if (time > now + DAY) return { problem: "The date is in the future." };
  if (time < now - 730 * DAY) return { problem: "The date is more than two years ago. Check the year." };
  if (!bill.payee) return { problem: "Enter who was paid." };
  if (!(amount > 0)) return { problem: "Enter the amount as a number, such as 125.50." };
  if (amount > 250000) return { problem: "That amount looks too large. Check it." };
  if (!choices.categories.includes(bill.category)) return { problem: "Choose a category." };
  if (!choices.paidBy.includes(bill.paidBy)) return { problem: "Choose who paid." };
  if (bill.payee.length > 100 || bill.check.length > 40 || bill.note.length > 300) return { problem: "One of the entries is too long." };
  return { bill };
}

/** What an owner's own payment counts toward. Every owner starts 2027 even, and barn work is kept apart from dues. */
function countsToward(bill, year) {
  if (bill.paidBy === LLC) return null;
  if (year < 2027) return "Before 2027";
  return bill.category === "Barns" ? "Barn work" : "Dues";
}

/** Saves the bill, unless one just like it is already there. */
export async function addBill(env, bill, person, evenIfSimilar) {
  const [[head = [], ...rows]] = await readRanges(env, env.FINANCE_SHEET_ID, [TRANSACTIONS], { fresh: true });
  const missing = NEEDED.filter(h => !head.includes(h));
  if (missing.length) throw new Problem("sheet-columns", "missing " + missing.join(", "));
  const cell = (row, name) => row[head.indexOf(name)];
  const similar = rows.find(r => cell(r, "Type") === "Expense" && Date.parse(cell(r, "Date") + " UTC") === bill.time
    && cents(cell(r, "Amount")) === cents(bill.amount) && same(cell(r, "Payee"), bill.payee));
  if (similar && !evenIfSimilar) return { similar: true };

  const last = Math.max(0, ...rows.map(r => Number(/^T(\d+)$/.exec(cell(r, "ID"))?.[1] ?? 0)));
  const year = new Date(bill.time).getUTCFullYear();
  const values = {
    ID: "T" + String(last + 1).padStart(4, "0"),
    Date: bill.time / DAY + 25569, // how Sheets stores a date: days since 12/30/1899
    Year: year, Type: "Expense", Category: bill.category, Payee: bill.payee, Amount: bill.amount, "Paid by": bill.paidBy,
    "Counts toward": countsToward(bill, year), "Check or ref": bill.check || null, Memo: bill.note || null,
    Status: person.title === "treasurer" ? "OK" : "Check", // the sheet highlights "Check" rows for the treasurer
    "Entered by": person.name + ", on the site"
  };
  await appendRow(env, env.FINANCE_SHEET_ID, TRANSACTIONS, head.map(h => values[h] ?? null));
  return { id: values.ID, countsToward: values["Counts toward"] };
}
