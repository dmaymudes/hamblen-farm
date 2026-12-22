import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, createSign, createVerify } from "node:crypto";
import worker from "../src/index.js";
import { findPerson } from "../src/access.js";
import { forgetEverything } from "../src/google.js";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const access = generateKeyPairSync("rsa", { modulusLength: 2048 });
const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const TEAM = "https://team.example.com";
const env = {
  ACCESS_TEAM: TEAM,
  ACCESS_AUD: "farm",
  FINANCE_SHEET_ID: "SHEET",
  GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: "robot@example.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) })
};
const TABS = {
  "People!A1:Z": [["Name", "Role", "Google account"], ["Tess", "Treasurer", "tess@example.com"], ["Olive", "Owner", "Olive@Example.com, olive2@example.com"],
    ["Fern", "Family", "fern@example.com"], ["Nobody", "Owner", ""], ["Odd", "Guest", "odd@example.com"]],
  "Dues!A1:Z": [["Year", "Owner", "Dues", "Private note", "Paid in", "Bills paid directly", "Still to pay"], ["2027", "Olive", "$10.00", "hidden", "$4.00", "$1.00", "$5.00"]],
  "'Bank balance'!A1:Z": [["Date", "Balance"], ["1/5/2027", "$20.00"], ["5/10/2021", "$1.00"]]
};
const part = value => Buffer.from(JSON.stringify(value)).toString("base64url");
function accessToken(claims, { key = access.privateKey, alg = "RS256", kid = "k1" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = part({ alg, kid }) + "." + part({ iss: TEAM, aud: ["farm"], nbf: now - 5, exp: now + 600, ...claims });
  return body + "." + createSign("RSA-SHA256").update(body).sign(key, "base64url");
}
let requested, sheetStatus;
beforeEach(() => {
  forgetEverything();
  requested = [];
  sheetStatus = 200;
  globalThis.fetch = async (url, options) => {
    if (url === "https://oauth2.googleapis.com/token") {
      const [h, p, s] = options.body.get("assertion").split(".");
      assert.ok(createVerify("RSA-SHA256").update(h + "." + p).verify(publicKey, s, "base64url"), "signed with the account's key");
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    if (url === TEAM + "/cdn-cgi/access/certs") return Response.json({ keys: [{ ...access.publicKey.export({ format: "jwk" }), kid: "k1" }] });
    assert.equal(options.headers.Authorization, "Bearer tok");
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
  assert.deepEqual(body.balance, { Date: "1/5/2027", Balance: "$20.00" });
  assert.equal(body.dues[0]["Still to pay"], "$5.00");
  assert.ok(!JSON.stringify(body).includes("hidden"));
  assert.equal(headers.get("cache-control"), "no-store");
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
