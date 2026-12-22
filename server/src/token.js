// Checks the signed token that Cloudflare Access adds to each request it lets through.
// Workers that also serve static files don't get ctx.access, so the token is verified here.
import { Problem } from "./problem.js";

const CERTS_MS = 60 * 60 * 1000;
let certs = null; // { url, keys, expires }

const bytes = text => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const decode = text => JSON.parse(new TextDecoder().decode(bytes(text)));

function findToken(request) {
  const header = request.headers.get("Cf-Access-Jwt-Assertion");
  if (header) return header;
  const cookie = (request.headers.get("Cookie") || "").split(/;\s*/).find(c => c.startsWith("CF_Authorization="));
  return cookie ? cookie.slice("CF_Authorization=".length) : null;
}

async function findKey(env, kid) {
  const url = env.ACCESS_TEAM + "/cdn-cgi/access/certs";
  const lookup = () => certs.keys.find(k => k.kid === kid);
  if (certs && certs.url === url && certs.expires > Date.now() && lookup()) return lookup();
  const response = await fetch(url); // also refetches when Cloudflare has changed its keys
  if (!response.ok) throw new Problem("access-keys-unavailable", String(response.status));
  certs = { url, keys: (await response.json()).keys, expires: Date.now() + CERTS_MS };
  return lookup();
}

/** Returns the signed-in person's email address, or null if the token is missing or not valid for this site. */
export async function signedInEmail(request, env) {
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) throw new Problem("access-not-configured");
  const token = findToken(request);
  if (!token) return refuse("no token");

  const parts = token.split(".");
  let header, claims, signature;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
    signature = bytes(parts[2]);
  } catch (e) { return refuse("unreadable token"); }

  if (header.alg !== "RS256") return refuse("unexpected algorithm");
  const jwk = await findKey(env, header.kid);
  if (!jwk) return refuse("unknown key");
  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  if (!await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signature, signed)) return refuse("bad signature");

  const now = Date.now() / 1000;
  if (claims.iss !== env.ACCESS_TEAM) return refuse("wrong issuer");
  const audiences = env.ACCESS_AUD.split(",").map(a => a.trim()).filter(Boolean);
  if (![].concat(claims.aud).some(a => audiences.includes(a))) return refuse("wrong audience");
  if (!(claims.exp > now) || claims.nbf > now + 60) return refuse("expired token");
  return claims.email || refuse("no email in token");
}

function refuse(reason) {
  console.warn("Sign-in refused: " + reason);
  return null;
}
