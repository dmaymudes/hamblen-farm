import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign, createVerify } from "node:crypto";
import worker from "../src/index.js";
import { findPerson } from "../src/access.js";
import { allowedEmails, syncSignInList } from "../src/sync.js";
import { forgetEverything } from "../src/google.js";
import { forgetPhotos } from "../src/photos.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const access = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const TEAM = "https://team.example.com";
const env = {
  ACCESS_TEAM: TEAM,
  ACCESS_AUD: "older, farm",
  ASSETS: { fetch: async () => new Response("page") },
  FINANCE_SHEET_ID: "SHEET",
  PHOTOS_FOLDER_ID: "FOLDER",
  GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: "robot@example.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) })
};
const RECENT = new Date(Date.now() - 5 * 86400000).toLocaleDateString("en-US");
const TABS = {
  "People!A1:Z": [["Name", "Role", "Google account"], ["Tess", "Treasurer", "tess@example.com"], ["Olive", "Owner", "Olive@Example.com, olive2@example.com"],
    ["Fern", "Family", "fern@example.com"], ["Nobody", "Owner", ""], ["Odd", "Guest", "odd@example.com"]],
  "Dues!A1:Z": [["Year", "Owner", "Dues", "Private note", "Paid in", "Bills paid directly", "Still to pay"], ["2027", "Olive", "$10.00", "hidden", "$4.00", "$1.00", "$5.00"]],
  "'Bank balance'!A1:Z": [["Date", "Balance"], [RECENT, "$20.00"], ["5/10/2021", "$1.00"]],
  "'Spending by year'!A1:Z": [["Year", "Paint", "Oil", "Rope", "Barns", "Total spending", "Other income", "Net cost", "Spending without barns"],
    ["2023", "$9", "$1", "-", "-", "$10", "-", "$10", "$10"], ["2024", "$1", "-", "-", "$7", "$8", "-", "$8", "$1"], ["2025", "$2", "-", "$3", "-", "$5", "-", "$5", "$5"],
    ["2026", "$4", "-", "-", "$6", "$10", "-", "$10", "$4"], ["2027", "-", "-", "-", "-", "-", "-", "-", "-"], ["All years", "$16", "$1", "$3", "$13", "$33", "-", "$33", "$20"]],
  "Budget!A1:Z": budgetTab("No"),
  "Settings!A1:Z": [["Settings"], [], ["Type", "Category", "Paid by"], ["Expense", "Paint", "LLC account"], ["Refund", "Barns", "Olive"], ["Income", "Other income"]],
  "Transactions!A1:Z": [["ID", "Date", "Year", "Type", "Category", "Payee", "Amount", "Paid by", "Counts toward", "Check or ref", "Memo", "Status", "Question", "Entered by"],
    ["T0009", "1/5/2027", "2027", "Expense", "Paint", "Pat's Paint", "1,200.50", "Olive"], ["", "1/6/2027", "2027", "Expense", "Paint", "No number", "3.00"]]
};
function budgetTab(show) {
  return [["Year", "Category", "Budget", "Spent so far", "One year before", "How the amount was set", "Show to all owners?"],
    ["2026", "Paint", "$1", "$1", "$1", "", "Yes"], ["2027", "Paint", "$5", "-", "$4", "guess", show], ["2027", "Total", "$5", "-", "$4"]];
}
const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
function accessToken(claims, { key = access.privateKey, alg = "RS256", kid = "k1" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = part({ alg, kid }) + "." + part({ iss: TEAM, aud: ["farm"], nbf: now - 5, exp: now + 600, ...claims });
  return body + "." + createSign("RSA-SHA256").update(body).sign(key, "base64url");
}
const DRIVE_FILES = [
  { id: "ph-1", name: "The barn.v2.jpg", thumbnailLink: "https://pictures.example.com/one=s220" },
  { id: "ph-2", name: "IMG_1.HEIC", description: "Porch ", thumbnailLink: "https://pictures.example.com/two=s220" },
  { id: "ph-3", name: "Still uploading.jpg" }
];
let requested, sheetStatus, appended, pictures, drive;
beforeEach(() => {
  forgetEverything();
  forgetPhotos();
  pictures = [];
  drive = () => Response.json({ files: DRIVE_FILES });
  requested = [];
  appended = [];
  sheetStatus = 200;
  globalThis.fetch = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const [h, p, s] = options.body.get("assertion").split(".");
      assert.ok(createVerify("RSA-SHA256").update(h + "." + p).verify(publicKey, s, "base64url"), "signed with the account's key");
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    if (url === TEAM + "/cdn-cgi/access/certs") return Response.json({ keys: [{ ...access.publicKey.export({ format: "jwk" }), kid: "k1" }] });
    assert.equal(options.headers.Authorization, "Bearer tok");
    if (url.startsWith("https://www.googleapis.com/drive/v3/files?")) {
      assert.ok(new URL(url).searchParams.get("q").startsWith("'FOLDER' in parents and "));
      return drive();
    }
    if (url.startsWith("https://pictures.example.com/")) {
      pictures.push(url);
      return new Response("picture", { headers: { "Content-Type": "image/jpeg", "Set-Cookie": "x=y" } });
    }
    if (options.method === "POST") {
      assert.equal(url, "https://sheets.googleapis.com/v4/spreadsheets/SHEET/values/Transactions!A1%3AZ:append?valueInputOption=RAW");
      if (sheetStatus === 200) appended.push(...JSON.parse(options.body).values);
      return Response.json({}, { status: sheetStatus });
    }
    const ranges = new URL(url).searchParams.getAll("ranges");
    requested.push(...ranges);
    return Response.json({ valueRanges: ranges.map(r => ({ values: TABS[r] })) }, { status: sheetStatus });
  };
});
async function send(headers, path = "/farm/api/home", method = "GET") {
  const response = await worker.fetch(new Request("https://x.test" + path, { method, headers }), env);
  return { status: response.status, body: await response.json(), headers: response.headers };
}
const visit = (email, path, method) => send({ "Cf-Access-Jwt-Assertion": accessToken({ email }) }, path, method);

test("owner sees dues and the latest balance, and only the expected columns", async () => {
  const { status, body, headers } = await visit("olive2@example.com");
  assert.equal(status, 200);
  assert.equal(body.role, "owner");
  assert.deepEqual(body.balance, { Date: RECENT, Balance: "$20.00" });
  assert.equal(body.dues[0]["Still to pay"], "$5.00");
  assert.ok(!JSON.stringify(body).includes("hidden"));
  assert.equal(headers.get("cache-control"), "no-store");
});
test("owners see recent and older spending by category, with the barns kept apart", async () => {
  assert.deepEqual((await visit("olive@example.com")).body.spending, {
    years: ["2026", "2025", "2024"],
    rows: [["Paint", "$4", "$2", "$1"], ["Rope", "-", "$3", "-"]],
    total: ["$4", "$5", "$1"],
    history: {
      columns: ["Paint", "Oil", "Rope"],
      rows: [["2026", "$4", "$4", "-", "-"], ["2025", "$5", "$2", "-", "$3"], ["2024", "$1", "$1", "-", "-"], ["2023", "$10", "$9", "$1", "-"], ["All years", "$20", "$16", "$1", "$3"]]
    },
    barns: { years: [["2026", "$6"], ["2024", "$7"]], total: "$13" }
  });
});
test("a draft budget goes to the treasurer only, until the sheet says to show it", async () => {
  const lines = [["Paint", "$5", "-", "$4"], ["Total", "$5", "-", "$4"]];
  assert.deepEqual((await visit("tess@example.com")).body.budget, { year: "2027", draft: true, lines });
  assert.equal((await visit("olive@example.com")).body.budget, null);
  forgetEverything();
  TABS["Budget!A1:Z"] = budgetTab("Yes");
  try { assert.deepEqual((await visit("olive@example.com")).body.budget, { year: "2027", draft: false, lines }); }
  finally { TABS["Budget!A1:Z"] = budgetTab("No"); }
});
test("treasurer counts as an owner, and case does not matter", async () => {
  assert.equal((await visit("TESS@example.com")).body.role, "owner");
});
test("family gets no money, and the money tabs are not even read", async () => {
  const { status, body } = await visit("fern@example.com");
  assert.equal(status, 200);
  assert.deepEqual(body, { name: "Fern", role: "family" });
  assert.deepEqual(requested, ["People!A1:Z"]);
});
test("strangers, unknown roles and part-matches are refused", async () => {
  for (const email of ["stranger@example.com", "odd@example.com", "ern@example.com", "olive@example.com.evil.com"]) {
    const { status, body } = await visit(email);
    assert.equal(status, 403, email);
    assert.deepEqual(body, { error: "not-invited", email });
  }
});
test("the sign-in cookie works when the header is missing", async () => {
  assert.equal((await send({ Cookie: "a=b; CF_Authorization=" + accessToken({ email: "tess@example.com" }) })).body.role, "owner");
});
test("missing, forged, expired or borrowed tokens are refused without reading the sheet", async () => {
  const email = "tess@example.com", good = accessToken({ email });
  const swapped = good.split(".").with(1, accessToken({ email, exp: 9999999999 }).split(".")[1]).join(".");
  const bad = {
    missing: null, garbage: "abc", dots: "a.b.c", swapped,
    "other signer": accessToken({ email }, { key: stranger.privateKey }),
    "no algorithm": accessToken({ email }, { alg: "none" }),
    "unknown key": accessToken({ email }, { kid: "k2" }),
    "blank audience": accessToken({ email, aud: [""] }),
    expired: accessToken({ email, exp: 1000 }),
    "no expiry": accessToken({ email, exp: undefined }),
    "not yet valid": accessToken({ email, nbf: 9999999999 }),
    "other site": accessToken({ email, aud: ["other"] }),
    "other team": accessToken({ email, iss: "https://evil.example.com" }),
    "no email": accessToken({})
  };
  for (const [name, token] of Object.entries(bad)) {
    assert.equal((await send(token ? { "Cf-Access-Jwt-Assertion": token } : {})).status, 401, name);
  }
  assert.deepEqual(requested, []);
});
test("blank addresses never match a row without one", () => {
  assert.equal(findPerson(TABS["People!A1:Z"], ""), null);
  assert.equal(findPerson(TABS["People!A1:Z"], " , "), null);
});
test("other paths and methods are not found", async () => {
  assert.equal((await visit("tess@example.com", "/farm/api/other")).status, 404);
  assert.equal((await visit("tess@example.com", "/farm/api/home", "POST")).status, 404);
});
test("pages are served to anyone, and www and http go to the main address", async () => {
  const get = url => worker.fetch(new Request(url), env);
  assert.equal(await (await get("https://x.test/")).text(), "page");
  assert.deepEqual(requested, []);
  const moved = await get("https://www.x.test/farm/?a=1");
  assert.equal(moved.status, 301);
  assert.equal(moved.headers.get("location"), "https://x.test/farm/?a=1");
  assert.equal((await get("http://x.test/farm/")).headers.get("location"), "https://x.test/farm/");
});
const JANUARY = Date.UTC(2027, 0, 20);
const BILL = { date: "2027-01-10", payee: "  Rae  Roofer ", amount: "$1,250.5", category: "Paint", paidBy: "Olive", check: "12", note: "=1+1" };
async function enter(email, changes = {}, headers = {}) {
  const now = Date.now;
  Date.now = () => JANUARY;
  try {
    const token = accessToken({ email, nbf: JANUARY / 1000 - 5, exp: JANUARY / 1000 + 600 });
    const request = new Request("https://x.test/farm/api/bills", {
      method: "POST", headers: { "Cf-Access-Jwt-Assertion": token, Origin: "https://x.test", ...headers },
      body: typeof changes === "string" ? changes : JSON.stringify({ ...BILL, ...changes })
    });
    const response = await worker.fetch(request, env);
    return { status: response.status, body: await response.json() };
  } finally { Date.now = now; }
}
test("an owner adds a bill, and what they paid themselves counts toward dues", async () => {
  assert.deepEqual(await enter("olive@example.com"), { status: 201, body: { id: "T0010", countsToward: "Dues" } });
  assert.deepEqual(appended, [["T0010", 46397, 2027, "Expense", "Paint", "Rae Roofer", 1250.5, "Olive", "Dues", "12", "=1+1", "Check", null, "Olive, on the site"]]);
});
test("barn work, LLC bills and older bills don't count toward dues", async () => {
  for (const [changes, expected] of [[{ category: "Barns" }, "Barn work"], [{ paidBy: "LLC account" }, null], [{ date: "2026-12-30" }, "Before 2027"]]) {
    assert.equal((await enter("tess@example.com", changes)).body.countsToward, expected);
    assert.equal(appended.at(-1)[11], "OK", "the treasurer's own bills need no check");
  }
});
test("a bill that is already there is saved only when the person says so", async () => {
  const again = { date: "2027-01-05", payee: "pat's paint", amount: "1200.50" };
  assert.deepEqual(await enter("olive@example.com", again), { status: 409, body: { error: "similar" } });
  assert.deepEqual(appended, []);
  assert.equal((await enter("olive@example.com", { ...again, evenIfSimilar: true })).status, 201);
});
test("incomplete or odd bills are refused with a reason", async () => {
  for (const changes of [{ date: "" }, { date: "2027-02-30" }, { date: "2027-02-10" }, { date: "2020-01-01" }, { payee: " " }, { payee: "x".repeat(101) }, { amount: "" }, { amount: "0" },
    { amount: "-5" }, { amount: "abc" }, { amount: "0.001" }, { amount: "9999999" }, { category: "Other income" }, { category: ["Paint"] }, { paidBy: "Stranger" }, "not json", "null", "x".repeat(6000)]) {
    const { status, body } = await enter("olive@example.com", changes);
    assert.equal(status, 400, JSON.stringify(changes).slice(0, 60));
    assert.ok(body.problem);
  }
  assert.deepEqual(appended, []);
});
test("family, strangers and other sites can't add bills", async () => {
  assert.equal((await enter("fern@example.com")).status, 404);
  assert.equal((await enter("stranger@example.com")).status, 403);
  assert.equal((await enter("olive@example.com", {}, { Origin: "https://evil.example.com" })).status, 403);
  assert.equal((await enter("olive@example.com", {}, { "Cf-Access-Jwt-Assertion": "a.b.c" })).status, 401);
  assert.deepEqual(appended, []);
});
test("the form offers the sheet's categories and this year's owners", async () => {
  assert.deepEqual((await visit("olive@example.com")).body.billChoices, { categories: ["Paint", "Barns"], paidBy: ["LLC account", "Olive"] });
});
async function photo(path, headers) {
  const response = await worker.fetch(new Request("https://x.test/farm/api/photos/" + path, { headers }), env);
  return { status: response.status, text: await response.text(), headers: response.headers };
}
const as = email => ({ "Cf-Access-Jwt-Assertion": accessToken({ email }) });
test("family sees the photos with captions, and no links into Drive", async () => {
  const { status, body } = await visit("fern@example.com", "/farm/api/photos");
  assert.equal(status, 200);
  assert.deepEqual(body, [{ id: "ph-1", caption: "The barn.v2" }, { id: "ph-2", caption: "Porch" }]);
});
test("a photo is Google's resized copy, kept only by the visitor's own browser", async () => {
  const { status, text, headers } = await photo("ph-1/small", as("fern@example.com"));
  assert.deepEqual([status, text, headers.get("content-type")], [200, "picture", "image/jpeg"]);
  assert.match(headers.get("cache-control"), /^private/);
  assert.equal(headers.get("set-cookie"), null);
  await photo("ph-2/large", as("fern@example.com"));
  assert.deepEqual(pictures, ["https://pictures.example.com/one=s900", "https://pictures.example.com/two=s1800"]);
});
test("nobody opens a photo without being signed in and on the People tab", async () => {
  assert.equal((await photo("ph-1/small", {})).status, 401);
  assert.equal((await photo("ph-1/small", { "Cf-Access-Jwt-Assertion": "a.b.c" })).status, 401);
  assert.equal((await photo("ph-1/small", as("stranger@example.com"))).status, 403);
  assert.equal((await send({}, "/farm/api/photos")).status, 401);
  assert.equal((await visit("stranger@example.com", "/farm/api/photos")).status, 403);
  assert.deepEqual(pictures, []);
});
test("only photos in the folder can be opened, in the two sizes", async () => {
  for (const path of ["SHEET/small", "ph-3/small", "ph-1/huge", "ph-1/constructor", "ph-1", "ph-1/small/x"]) assert.equal((await photo(path, as("tess@example.com"))).status, 404, path);
  assert.deepEqual(pictures, []);
});
test("a Drive failure has its own code and leaves the rest of the page alone", async () => {
  drive = () => Response.json({ error: { details: [{ reason: "SERVICE_DISABLED" }] } }, { status: 403 });
  assert.deepEqual((await visit("fern@example.com", "/farm/api/photos")).body, { error: "server", code: "drive-service-off" });
  assert.equal((await visit("fern@example.com")).status, 200);
});
test("a Google failure shows only a short code", async () => {
  sheetStatus = 403;
  const { status, body } = await visit("tess@example.com");
  assert.equal(status, 500);
  assert.deepEqual(body, { error: "server", code: "sheet-not-shared" });
});
test("each problem with the Google key has its own code, and never shows the key", async () => {
  const saved = env.GOOGLE_SERVICE_ACCOUNT;
  const cases = [[undefined, "google-key-missing"], ["secret text", "google-key-not-json"], ['{"type":"x"}', "google-key-incomplete"],
    ['{"client_email":"a","private_key":"secret"}', "google-key-damaged"]];
  try {
    for (const [value, code] of cases) {
      env.GOOGLE_SERVICE_ACCOUNT = value;
      assert.deepEqual((await visit("tess@example.com")).body, { error: "server", code });
    }
  } finally { env.GOOGLE_SERVICE_ACCOUNT = saved; }
});
test("repeat visits reuse the last read for a short while", async () => {
  await visit("fern@example.com");
  await visit("fern@example.com");
  assert.equal(requested.length, 1);
});
test("an old balance is left out", async () => {
  const tab = TABS["'Bank balance'!A1:Z"], saved = tab.splice(1, 1);
  try { assert.equal((await visit("tess@example.com")).body.balance, null); }
  finally { tab.splice(1, 0, ...saved); }
});

const list = emails => emails.map(email => ({ email: { email } }));
async function sync(policies, extra = {}) {
  const sheets = globalThis.fetch, puts = [];
  globalThis.fetch = async (url, options) => {
    if (!url.startsWith("https://api.cloudflare.com/")) return sheets(url, options);
    assert.equal(options.headers.Authorization, "Bearer cf");
    if (options.method !== "PUT") return Response.json({ result: policies });
    puts.push({ url, body: JSON.parse(options.body) });
    return Response.json({ result: {} });
  };
  const result = await syncSignInList({ ...env, ACCESS_API_TOKEN: "cf", ACCESS_ACCOUNT: "acct", ACCESS_POLICY: "Owner emails", ...extra });
  return { result, puts };
}
const EXPECTED = ["fern@example.com", "olive2@example.com", "olive@example.com", "tess@example.com"];
const policy = { id: "p1", name: "Owner emails", decision: "allow", session_duration: "730h", app_count: 1, include: list(["old@example.com"]) };

test("the sign-in list is made to match the People tab, keeping other settings", async () => {
  const { result, puts } = await sync([{ ...policy, id: "p0", name: "Other" }, policy]);
  assert.equal(result, "updated");
  assert.equal(puts.length, 1);
  assert.ok(puts[0].url.endsWith("/accounts/acct/access/policies/p1"));
  assert.deepEqual(puts[0].body, { name: "Owner emails", decision: "allow", session_duration: "730h", include: list(EXPECTED) });
});
test("nothing is written when the lists already match, or without a token", async () => {
  assert.deepEqual(await sync([{ ...policy, include: list([...EXPECTED].reverse()) }]), { result: "same", puts: [] });
  assert.deepEqual(await sync([policy], { ACCESS_API_TOKEN: undefined }), { result: "off", puts: [] });
});
test("a missing, doubled or differently built policy is left alone", async () => {
  await assert.rejects(sync([]), { code: "access-policy-not-found" });
  await assert.rejects(sync([policy, policy]), { code: "access-policy-not-found" });
  await assert.rejects(sync([{ ...policy, include: [{ everyone: {} }] }]), { code: "access-policy-not-a-list" });
});
test("a damaged People tab never produces a list", () => {
  const head = ["Name", "Role", "Email"];
  assert.throws(() => allowedEmails([head]), { code: "people-tab-no-treasurer" });
  assert.throws(() => allowedEmails([head, ["T", "Treasurer", ""], ["O", "Owner", "o@example.com"]]), { code: "people-tab-no-treasurer" });
  assert.throws(() => allowedEmails([head, ["T", "Treasurer", "t@example.com"], ["O", "Owner", "oops"]]), { code: "people-tab-bad-email" });
  assert.throws(() => allowedEmails([]), { code: "people-tab-columns" });
});
