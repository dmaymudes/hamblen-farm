// The one place that decides who someone is and what they may see.
import { readRanges } from "./google.js";
import { Problem } from "./problem.js";
import { signedInEmail } from "./token.js";

const ROLES = { treasurer: "owner", owner: "owner", family: "family" };
const clean = value => String(value ?? "").trim().toLowerCase();

/** Finds an email address on the People tab. Returns { name, role } or null. */
export function findPerson(rows, email) {
  const [head = [], ...people] = rows;
  const columns = head.map(clean);
  const name = columns.indexOf("name"), role = columns.indexOf("role");
  const address = columns.findIndex(c => c === "email" || c === "google account");
  if (name < 0 || role < 0 || address < 0) throw new Problem("people-tab-columns");

  const wanted = clean(email);
  if (!wanted) return null;
  // A cell can hold several addresses, separated by commas, spaces or new lines.
  const row = people.find(r => clean(r[address]).split(/[\s,;]+/).includes(wanted));
  const known = row && ROLES[clean(row[role])];
  return known ? { name: String(row[name] ?? ""), role: known } : null;
}

/** Returns who sent this request. Without a valid Cloudflare Access sign-in, email is null. */
export async function identify(request, env) {
  const email = await signedInEmail(request, env);
  if (!email) return { email: null, person: null };
  const [people] = await readRanges(env, env.FINANCE_SHEET_ID, ["People!A1:Z"]);
  return { email, person: findPerson(people, email) };
}
