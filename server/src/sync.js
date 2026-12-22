// Keeps the email addresses in the Cloudflare Access policy the same as those on the People tab.
import { listPeople, readPeople } from "./access.js";
import { Problem } from "./problem.js";

const MAX_PEOPLE = 50; // Cloudflare's free plan
const WRITABLE = ["name", "decision", "exclude", "require", "session_duration", "approval_required", "approval_groups",
  "isolation_required", "purpose_justification_required", "purpose_justification_prompt", "mfa_config", "connection_rules"];

async function cloudflare(env, path, options = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.ACCESS_ACCOUNT}/access/policies${path}`, {
    ...options, headers: { Authorization: "Bearer " + env.ACCESS_API_TOKEN, "Content-Type": "application/json" }
  });
  if (!response.ok) throw new Problem("access-api-" + response.status, await response.text());
  return (await response.json()).result;
}

/** Returns the addresses that should be able to sign in. Throws rather than return a list that would lock everyone out. */
export function allowedEmails(rows) {
  const people = listPeople(rows);
  const emails = [...new Set(people.flatMap(p => p.emails))].sort();
  const wrong = emails.filter(e => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
  if (wrong.length) throw new Problem("people-tab-bad-email", wrong.length + " address(es) are not valid");
  if (!people.some(p => p.title === "treasurer" && p.emails.length)) throw new Problem("people-tab-no-treasurer");
  if (emails.length > MAX_PEOPLE) throw new Problem("people-tab-too-many");
  return emails;
}

export async function syncSignInList(env) {
  if (!env.ACCESS_API_TOKEN) return "off";
  const wanted = allowedEmails(await readPeople(env));

  const found = (await cloudflare(env, "?per_page=100")).filter(p => p.name === env.ACCESS_POLICY);
  if (found.length !== 1) throw new Problem("access-policy-not-found", found.length + " policies have that name");
  const [policy] = found;
  // Only ever manage a plain list of emails, never a policy someone has set up another way.
  if (policy.decision !== "allow" || !policy.include?.length || policy.include.some(rule => !rule.email?.email)) {
    throw new Problem("access-policy-not-a-list");
  }
  const current = policy.include.map(rule => rule.email.email.toLowerCase()).sort();
  if (current.join() === wanted.join()) return "same";

  const kept = Object.fromEntries(WRITABLE.filter(k => policy[k] != null).map(k => [k, policy[k]]));
  await cloudflare(env, "/" + policy.id, {
    method: "PUT", body: JSON.stringify({ ...kept, include: wanted.map(email => ({ email: { email } })) })
  });
  console.log(`Sign-in list updated: ${current.length} to ${wanted.length} addresses`);
  return "updated";
}
