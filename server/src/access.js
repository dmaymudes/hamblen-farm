// The one place that decides who someone is and what they may see.
import { readRanges } from "./google.js";
import { Problem } from "./problem.js";
import { signedInEmail } from "./token.js";

const ROLES = { treasurer: "owner", owner: "owner", family: "family" };
const clean = value => String(value ?? "").trim().toLowerCase();

/** Reads the People tab into { name, title, role, emails }, leaving out rows without a role we know. */
export function listPeople(rows) {
  const [head = [], ...people] = rows;
  const columns = head.map(clean);
  const name = columns.indexOf("name"), role = columns.indexOf("role");
  const address = columns.findIndex(c => c === "email" || c === "google account");
  if (name < 0 || role < 0 || address < 0) throw new Problem("people-tab-columns");
  return people.filter(r => ROLES[clean(r[role])]).map(r => ({
    name: String(r[name] ?? ""),
    title: clean(r[role]),
    role: ROLES[clean(r[role])],
    emails: clean(r[address]).split(/[\s,;]+/).filter(Boolean) // a cell can hold several addresses
  }));
}

/** Finds an email address on the People tab. Returns { name, title, role } or null. */
export function findPerson(rows, email) {
  const person = listPeople(rows).find(p => p.emails.includes(clean(email)));
  return person ? { name: person.name, title: person.title, role: person.role } : null;
}

export async function readPeople(env) {
  const [rows] = await readRanges(env, env.FINANCE_SHEET_ID, ["People!A1:Z"]);
  return rows;
}

/** Returns who sent this request. Without a valid Cloudflare Access sign-in, email is null. */
export async function identify(request, env) {
  const email = await signedInEmail(request, env);
  if (!email) return { email: null, person: null };
  const people = await readPeople(env);
  return { email, person: findPerson(people, email) };
}
