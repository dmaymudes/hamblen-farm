// Reads Google Sheets as the service account whose JSON key is in the GOOGLE_SERVICE_ACCOUNT secret.
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
const CACHE_MS = 30_000; // Google allows one account 60 reads a minute, and the whole family shares this one

let token = null; // { value, expires, account }
const cache = new Map();

const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeJson = value => base64url(new TextEncoder().encode(JSON.stringify(value)));

async function accessToken(env) {
  if (!env.GOOGLE_SERVICE_ACCOUNT) throw new Error("The GOOGLE_SERVICE_ACCOUNT secret is not set");
  const account = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT);
  if (token && token.account === account.client_email && token.expires > Date.now()) return token.value;

  const now = Math.floor(Date.now() / 1000);
  const unsigned = encodeJson({ alg: "RS256", typ: "JWT" }) + "." + encodeJson({
    iss: account.client_email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600
  });
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, "")), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: unsigned + "." + base64url(new Uint8Array(signature))
    })
  });
  if (!response.ok) throw new Error("Google refused the service account: " + response.status);
  const body = await response.json();
  token = { value: body.access_token, expires: Date.now() + (body.expires_in - 60) * 1000, account: account.client_email };
  return token.value;
}

/** Returns one array of rows per range, as displayed in the sheet. */
export async function readRanges(env, sheetId, ranges) {
  const key = sheetId + "|" + ranges.join("|");
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.rows;

  const query = ranges.map(r => "ranges=" + encodeURIComponent(r)).join("&");
  const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values:batchGet?${query}`, {
    headers: { Authorization: "Bearer " + await accessToken(env) }
  });
  if (!response.ok) throw new Error("Google Sheets answered " + response.status);
  const rows = (await response.json()).valueRanges.map(v => v.values || []);
  cache.set(key, { rows, expires: Date.now() + CACHE_MS });
  return rows;
}

export function forgetEverything() { // for tests
  token = null;
  cache.clear();
}
