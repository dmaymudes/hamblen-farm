// Signs in to Google, and reads Google Sheets, as the service account whose JSON key is in the GOOGLE_SERVICE_ACCOUNT secret.
import { Problem } from "./problem.js";

const SCOPE = "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.readonly"; // Drive is for the photos
const CACHE_MS = 30_000; // Google allows one account 60 reads a minute, and the whole family shares this one

let token = null; // { value, expires, account }
const cache = new Map();

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeJson = value => base64url(new TextEncoder().encode(JSON.stringify(value)));

export async function accessToken(env) {
  if (!env.GOOGLE_SERVICE_ACCOUNT) throw new Problem("google-key-missing");
  let account;
  try { account = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT); } catch (e) { throw new Problem("google-key-not-json"); }
  if (!account?.client_email || !account.private_key) throw new Problem("google-key-incomplete");
  if (token && token.account === account.client_email && token.expires > Date.now()) return token.value;

  const now = Math.floor(Date.now() / 1000);
  const unsigned = encodeJson({ alg: "RS256", typ: "JWT" }) + "." + encodeJson({
    iss: account.client_email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600
  });
  let key;
  try {
    const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
    key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch (e) { throw new Problem("google-key-damaged"); }
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + base64url(new Uint8Array(signature))
    })
  });
  if (!response.ok) throw new Problem("google-key-refused", await response.text());
  const body = await response.json();
  token = { value: body.access_token, expires: Date.now() + (body.expires_in - 60) * 1000, account: account.client_email };
  return token.value;
}

async function refuse(response, forbidden) {
  const detail = await response.text();
  if (detail.includes("SERVICE_DISABLED")) throw new Problem("sheets-service-off", detail);
  if (response.status === 403) throw new Problem(forbidden, detail);
  if (response.status === 404) throw new Problem("sheet-not-found", detail);
  throw new Problem("sheets-error-" + response.status, detail);
}

/** Returns one array of rows per range, as displayed in the sheet. "fresh" skips the short cache. */
export async function readRanges(env, sheetId, ranges, { fresh = false } = {}) {
  const key = sheetId + "|" + ranges.join("|");
  const hit = cache.get(key);
  if (!fresh && hit && hit.expires > Date.now()) return hit.rows;

  const query = ranges.map(r => "ranges=" + encodeURIComponent(r)).join("&");
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${query}`, {
    headers: { Authorization: "Bearer " + await accessToken(env) }
  });
  if (!response.ok) await refuse(response, "sheet-not-shared");
  const rows = (await response.json()).valueRanges.map(v => v.values || []);
  cache.set(key, { rows, expires: Date.now() + CACHE_MS });
  return rows;
}

/** Adds one row below a tab's last row. RAW keeps typed text as text, so nobody can add a formula. */
export async function appendRow(env, sheetId, range, row) {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW`, {
    method: "POST",
    headers: { Authorization: "Bearer " + await accessToken(env), "Content-Type": "application/json" },
    body: JSON.stringify({ values: [row] })
  });
  if (!response.ok) await refuse(response, "sheet-not-editable");
  cache.clear();
}

/** Overwrites single cells. RAW for the same reason as above. */
export async function writeCells(env, sheetId, data) {
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchUpdate`, {
    method: "POST",
    headers: { Authorization: "Bearer " + await accessToken(env), "Content-Type": "application/json" },
    body: JSON.stringify({ valueInputOption: "RAW", data })
  });
  if (!response.ok) await refuse(response, "sheet-not-editable");
  cache.clear();
}

export function forgetEverything() { // for tests
  token = null;
  cache.clear();
}
