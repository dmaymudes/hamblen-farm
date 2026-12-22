// The one place that decides who someone is and what they may see.
import { readRanges } from "./google.js";

const ROLES = { treasurer: "owner", owner: "owner", family: "family" };
const clean = value => String(value ?? "").trim().toLowerCase();

/** Finds an email address on the People tab. Returns { name, role } or null. */
export function findPerson(rows, email) {
  const [head = [], ...people] = rows;
  const columns = head.map(clean);
  const name = columns.indexOf("name"), role = columns.indexOf("role");
  const address = columns.findIndex(c => c === "email" || c === "google account");
  if (name < 0 || role < 0 || address < 0) throw new Error("The People tab needs Name, Role and Email columns");

  const wanted = clean(email);
  if (!wanted) return null;
  // A cell can hold several addresses, separated by commas, spaces or new lines.
  const row = people.find(r => clean(r[address]).split(/[\s,;]+/).includes(wanted));
  const known = row && ROLES[clean(row[role])];
  return known ? { name: String(row[name] ?? ""), role: known } : null;
}

/** Cloudflare Access has already checked the sign-in; ctx.access is missing if it did not. */
export async function identify(env, ctx) {
  const identity = ctx.access && await ctx.access.getIdentity();
  if (!identity?.email) return { email: null, person: null };
  const [people] = await readRanges(env, env.FINANCE_SHEET_ID, ["People!A1:Z"]);
  return { email: identity.email, person: findPerson(people, identity.email) };
}
