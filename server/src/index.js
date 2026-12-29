import { identify } from "./access.js";
import { addBill, billChoices, checkBill } from "./bills.js";
import { readRanges } from "./google.js";
import { changeLists, showLists } from "./lists.js";
import { listPhotos, readPhoto } from "./photos.js";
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

const EXTRA_COLUMNS = ["Year", "Barns", "Total spending", "Other income", "Net cost", "Spending without barns"];
const SPENDING_YEARS = 3;

/** Spending by category, for recent years and for every year. The barns are a project of their own, so they are kept apart. */
function spending(rows) {
  const categories = (rows[0] || []).filter(h => h && !EXTRA_COLUMNS.includes(h));
  const all = table(rows, ["Year", ...categories, "Barns", "Spending without barns"]);
  const isBlank = amount => !/[1-9]/.test(amount); // the sheet shows zero as "-"
  const years = all.filter(y => /^\d{4}$/.test(y.Year) && !(isBlank(y.Barns) && isBlank(y["Spending without barns"])))
    .sort((a, b) => b.Year - a.Year);
  const recent = years.slice(0, SPENDING_YEARS);
  const total = all.find(y => y.Year === "All years");
  const used = categories.filter(c => !years.every(y => isBlank(y[c])));
  return {
    years: recent.map(y => y.Year),
    rows: categories.map(c => [c, ...recent.map(y => y[c])]).filter(r => !r.slice(1).every(isBlank)),
    total: recent.map(y => y["Spending without barns"]),
    history: { columns: used, rows: [...years, ...(total ? [total] : [])].map(y => [y.Year, y["Spending without barns"], ...used.map(c => y[c])]) },
    barns: { years: years.filter(y => !isBlank(y.Barns)).map(y => [y.Year, y.Barns]), total: total?.Barns ?? "" }
  };
}

/** The newest budget. Until the sheet says to show it to all owners, only the treasurer gets it, marked as a draft. */
function budget(rows, title) {
  const all = table(rows, ["Year", "Category", "Budget", "Spent so far", "One year before", "Show to all owners?"]);
  const year = all.map(b => b.Year).sort().at(-1);
  const lines = all.filter(b => b.Year === year);
  const draft = !lines.some(b => b["Show to all owners?"].trim().toLowerCase() === "yes");
  if (!lines.length || (draft && title !== "treasurer")) return null;
  return { year, draft, lines: lines.map(b => [b.Category, b.Budget, b["Spent so far"], b["One year before"]]) };
}

const SETTINGS = "Settings!A1:Z";

/** What a form on this site sent. Returns { input }, or { refused } with the answer to give instead. */
async function readForm(request, unreadable) {
  // Browsers send a page's own address as Origin, so another site can't submit a form for someone who is signed in.
  if (request.headers.get("Origin") !== new URL(request.url).origin) return { refused: json({ error: "other-site" }, 403) };
  const body = await request.text();
  let input = null;
  if (body.length < 20000) try { input = JSON.parse(body); } catch (e) { /* refused below */ }
  if (input && typeof input === "object") return { input };
  return { refused: json({ error: "form", problem: unreadable + " could not be read. Reload the page and try again." }, 400) };
}

async function saveLists(request, env, person) {
  const { input, refused } = await readForm(request, "That");
  if (refused) return refused;
  const failure = await changeLists(env, input, person);
  if (failure?.status === 400 || failure?.status === 403) return json({ error: "lists", problem: failure.problem }, failure.status);
  return json({ ...await showLists(env, person), problem: failure?.problem }, failure?.status ?? 200);
}

async function saveBill(request, env, person) {
  const { input, refused } = await readForm(request, "The bill");
  if (refused) return refused;

  const [settings, dues] = await readRanges(env, env.FINANCE_SHEET_ID, [SETTINGS, "Dues!A1:Z"]);
  const { bill, problem } = checkBill(input, billChoices(settings, table(dues, ["Year", "Owner"])));
  if (problem) return json({ error: "bill", problem }, 400);
  const saved = await addBill(env, bill, person, input.evenIfSimilar === true);
  return saved.similar ? json({ error: "similar" }, 409) : json(saved, 201);
}

async function finances(env, title) {
  const [dues, balances, spent, planned, settings] = await readRanges(env, env.FINANCE_SHEET_ID,
    ["Dues!A1:Z", "'Bank balance'!A1:Z", "'Spending by year'!A1:Z", "Budget!A1:Z", SETTINGS]);
  const owed = table(dues, ["Year", "Owner", "Still to pay", "Paid in", "Bills paid directly", "Dues"]);
  const dated = table(balances, ["Date", "Balance"]).filter(b => b.Balance && !isNaN(Date.parse(b.Date)));
  dated.sort((a, b) => Date.parse(b.Date) - Date.parse(a.Date));
  return {
    dues: owed,
    billChoices: billChoices(settings, owed),
    spending: spending(spent),
    budget: budget(planned, title),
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
      if (request.method === "POST" && pathname === "/farm/api/bills" && person.role === "owner") return await saveBill(request, env, person);
      if (request.method === "GET" && pathname === "/farm/api/lists") return json(await showLists(env, person));
      if (request.method === "POST" && pathname === "/farm/api/lists") return await saveLists(request, env, person);
      if (request.method === "GET" && pathname === "/farm/api/photos") return json(await listPhotos(env));
      const [, photo, size] = pathname.match(/^\/farm\/api\/photos\/([\w-]+)\/(\w+)$/) || [];
      if (request.method === "GET" && photo) return await readPhoto(env, photo, size) || json({ error: "not-found" }, 404);
      if (request.method !== "GET" || pathname !== "/farm/api/home") return json({ error: "not-found" }, 404);
      const home = { name: person.name, role: person.role };
      if (person.role === "owner") Object.assign(home, await finances(env, person.title));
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
