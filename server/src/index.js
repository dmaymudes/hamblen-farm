import { identify } from "./access.js";
import { readRanges } from "./google.js";
import { Problem } from "./problem.js";
import { syncSignInList } from "./sync.js";

const json = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

const BALANCE_DAYS = 90; // an older balance would look like today's, so it is left out

/** Picks columns by header, so the sheet's columns can be reordered and new ones stay private. */
function table(rows, wanted) {
  const [head = [], ...body] = rows;
  const missing = wanted.filter(h => !head.includes(h));
  if (missing.length) throw new Problem("sheet-columns", "missing " + missing.join(", "));
  return body.filter(r => r.some(Boolean)).map(r => Object.fromEntries(wanted.map(h => [h, r[head.indexOf(h)] ?? ""])));
}

async function finances(env) {
  const [dues, balances] = await readRanges(env, env.FINANCE_SHEET_ID, ["Dues!A1:Z", "'Bank balance'!A1:Z"]);
  const dated = table(balances, ["Date", "Balance"]).filter(b => b.Balance && !isNaN(Date.parse(b.Date)));
  dated.sort((a, b) => Date.parse(b.Date) - Date.parse(a.Date));
  return {
    dues: table(dues, ["Year", "Owner", "Still to pay", "Paid in", "Bills paid directly", "Dues"]),
    balance: dated[0] && Date.now() - Date.parse(dated[0].Date) < BALANCE_DAYS * 86400000 ? dated[0] : null
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), { pathname } = url;
    const plain = url.protocol === "http:" && url.hostname !== "localhost";
    if (plain || url.hostname.startsWith("www.")) {
      url.protocol = "https:";
      url.hostname = url.hostname.replace(/^www\./, "");
      return Response.redirect(url.href, 301);
    }
    if (!pathname.startsWith("/farm/api/")) return env.ASSETS.fetch(request); // pages hold no private data

    try {
      const { email, person } = await identify(request, env);
      if (!email) return json({ error: "signed-out" }, 401);
      if (!person) return json({ error: "not-invited", email }, 403);
      if (request.method !== "GET" || pathname !== "/farm/api/home") return json({ error: "not-found" }, 404);
      const home = { name: person.name, role: person.role };
      if (person.role === "owner") Object.assign(home, await finances(env));
      return json(home);
    } catch (e) {
      console.error(e.message); // the details go to the log, not to the visitor
      return json({ error: "server", code: e instanceof Problem ? e.code : "unexpected" }, 500);
    }
  },

  async scheduled(event, env) {
    const result = await syncSignInList(env); // "updated", "same", or "off" when the Cloudflare token isn't set
    console.log("Sign-in list check: " + result);
  }
};
