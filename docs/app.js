"use strict";
/* Sign-in and access for the farm site.
   The page asks Google only for the drive.file permission, so it can open a sheet only after the
   signed-in person picks it once in Google's file picker. The picker lists only the sheets that
   person has been given, which makes sheet sharing the access control:
   finance sheet opens = owner, family sheet opens = family. */
const CFG = window.FARM_CONFIG;
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets/";
const TOKEN_KEY = "farm_token";
const DEMO = new URLSearchParams(location.search).get("demo"); // "owner" or "family"
const READY = Boolean(CFG.clientId && CFG.apiKey && CFG.projectNumber);

const $ = id => document.getElementById(id);
const state = { token: null, user: null, finance: false, family: false };
let tokenClient, chooseAccount = false;

/* ---------- small helpers ---------- */
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
class SignedOut extends Error {}

function show(content) {
  $("landing").hidden = true;
  $("app").hidden = false;
  $("who").textContent = state.user ? state.user.displayName || state.user.emailAddress : "";
  $("page").replaceChildren(...content);
}
function showLanding(note) {
  $("app").hidden = true;
  $("landing").hidden = false;
  $("sign-in-note").textContent = note || "";
}

/* ---------- Google scripts ---------- */
function loadScript(src) {
  return new Promise((resolve, reject) => {
    document.head.append(el("script", { src, async: true, onload: resolve,
      onerror: () => reject(new Error("Google’s sign-in could not load. Check your connection or ad blocker, then reload the page.")) }));
  });
}
let googleReady;
function loadGoogle() {
  googleReady = googleReady || Promise.all([
    loadScript("https://accounts.google.com/gsi/client"),
    loadScript("https://apis.google.com/js/api.js")
  ]);
  return googleReady;
}

/* ---------- sign-in ---------- */
function saveToken(token, seconds) {
  state.token = token;
  // Session storage lasts until the tab closes, so a reload within the hour doesn't ask again.
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expires: Date.now() + (seconds - 60) * 1000 })); } catch (e) { /* storage blocked */ }
}
function restoreToken() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY));
    if (saved && saved.expires > Date.now()) state.token = saved.token;
  } catch (e) { /* storage blocked */ }
  return Boolean(state.token);
}
function forget() {
  Object.assign(state, { token: null, user: null, finance: false, family: false });
  try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* storage blocked */ }
}
function signIn() {
  if (!READY) return showLanding("Sign-in isn’t ready yet. Please check back soon.");
  if (!window.google || !google.accounts) return showLanding("Google’s sign-in is still loading. Try again in a moment.");
  tokenClient = tokenClient || google.accounts.oauth2.initTokenClient({
    client_id: CFG.clientId,
    scope: SCOPE,
    callback: r => {
      if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) {
        return showLanding("The site needs the Google permission it asked for. Please try again and choose Continue.");
      }
      saveToken(r.access_token, Number(r.expires_in));
      enter();
    },
    error_callback: e => showLanding(e.type === "popup_failed_to_open"
      ? "Your browser blocked the Google window. Allow pop-ups for this site, then try again."
      : "Sign-in was not finished. You can try again.")
  });
  tokenClient.requestAccessToken({ prompt: chooseAccount ? "select_account" : "" });
  chooseAccount = false;
}
function signOut() {
  if (DEMO) { location.href = "./"; return; }
  forget();
  chooseAccount = true; // let the next person on this device pick their own account
  showLanding("You’re signed out.");
}

/* ---------- reading from Google ---------- */
async function get(url) {
  const r = await fetch(url, { headers: { Authorization: "Bearer " + state.token } });
  if (r.status === 401) throw new SignedOut("Your sign-in ran out. Please sign in again.");
  if (r.ok) return r.json();
  const body = await r.text();
  if (body.includes("SERVICE_DISABLED")) throw new Error("A Google service this site needs is switched off. Please tell the person who runs the site.");
  const error = new Error("Google could not answer (" + r.status + "). Try again in a minute.");
  error.noAccess = r.status === 403 || r.status === 404;
  throw error;
}
async function canOpen(sheetId) {
  if (!sheetId) return false;
  try { await get(SHEETS + sheetId + "?fields=spreadsheetId"); return true; }
  catch (e) { if (e.noAccess) return false; throw e; }
}
async function readTabs(sheetId, ranges) {
  const query = ranges.map(r => "ranges=" + encodeURIComponent(r)).join("&");
  const data = await get(SHEETS + sheetId + "/values:batchGet?" + query);
  return data.valueRanges.map(v => v.values || []);
}
async function checkAccess() {
  [state.finance, state.family] = await Promise.all([canOpen(CFG.financeSheetId), canOpen(CFG.familySheetId)]);
}
async function loadUser() {
  try { state.user = (await get("https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)")).user; }
  catch (e) { if (e instanceof SignedOut) throw e; } // the name is only for display
}

/* ---------- the one-time picker ---------- */
function openPicker() {
  const ids = [CFG.financeSheetId, CFG.familySheetId].filter(Boolean);
  return new Promise((resolve, reject) => {
    gapi.load("picker", {
      onerror: () => reject(new Error("Google’s file window could not load. Reload the page and try again.")),
      callback: () => {
        const p = google.picker;
        const view = new p.DocsView(p.ViewId.SPREADSHEETS).setFileIds(ids.join(",")).setMode(p.DocsViewMode.LIST);
        new p.PickerBuilder()
          .addView(view)
          .enableFeature(p.Feature.MULTISELECT_ENABLED)
          .setOAuthToken(state.token)
          .setDeveloperKey(CFG.apiKey)
          .setAppId(CFG.projectNumber) // without this the pick does not grant access
          .setTitle("Choose every sheet listed here, then Select")
          .setCallback(d => {
            if (d.action === p.Action.PICKED) resolve(true);
            if (d.action === p.Action.CANCEL) resolve(false);
          })
          .build().setVisible(true);
      }
    });
  });
}
async function pickSheets() {
  try {
    const picked = await openPicker();
    if (picked) await checkAccess();
    if (state.finance || state.family) return await showHome();
    showFirstTime(true);
  } catch (e) { fail(e); }
}

/* ---------- screens ---------- */
function fail(e) {
  if (e instanceof SignedOut) { forget(); return showLanding(e.message); }
  show([el("h1", { textContent: "Something went wrong" }), el("p", { textContent: e.message }),
    el("button", { type: "button", textContent: "Try again", onclick: enter })]);
}
function showFirstTime(retry) {
  const email = state.user && state.user.emailAddress;
  const content = [
    el("h1", { textContent: "One quick step, just this once" }),
    el("p", { textContent: "Google needs you to point out the farm’s files before this site can show them. In the window that opens, choose everything in the list, then choose Select." }),
    el("button", { type: "button", className: "go", textContent: "Choose the farm files", onclick: pickSheets })
  ];
  if (retry) content.push(el("p", { className: "notice", textContent:
    "Nothing was opened. If the list was empty, " + (email || "this Google account") + " hasn’t been invited yet. Sign out to try another account, or ask the person who invited you." }));
  show(content);
}
function countdown() {
  const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  let year = now.getFullYear();
  if (Date.UTC(year, 6, 4) < today) year++;
  const days = Math.round((Date.UTC(year, 6, 4) - today) / 86400000);
  return el("section", {}, el("h2", { textContent: "Until the Fourth of July" }),
    el("p", { className: "big", textContent: days === 0 ? "It’s today" : days === 1 ? "1 day" : days + " days" }));
}
const wholeDollars = s => String(s == null ? "" : s).replace(/\.00$/, "");

function duesSection(rows) {
  const section = el("section", {}, el("h2", { textContent: "Dues" }));
  const [head = [], ...body] = rows;
  const wanted = ["Owner", "Still to pay", "Paid in", "Bills paid directly", "Dues"].filter(h => head.includes(h));
  const yearAt = head.indexOf("Year");
  const years = body.map(r => Number(r[yearAt])).filter(Boolean);
  if (!wanted.includes("Owner") || !years.length) {
    section.append(el("p", { textContent: "The Dues tab in the finance sheet doesn’t have the columns this page looks for." }));
    return section;
  }
  const thisYear = new Date().getFullYear();
  const year = years.includes(thisYear) ? thisYear : Math.max(...years);
  section.firstChild.textContent = "Dues for " + year;
  const cell = (tag, h, text) => el(tag, { className: h === "Owner" ? "" : "num", textContent: text });
  section.append(el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...wanted.map(h => cell("th", h, h)))),
    el("tbody", {}, ...body.filter(r => Number(r[yearAt]) === year)
      .map(r => el("tr", {}, ...wanted.map(h => cell("td", h, wholeDollars(r[head.indexOf(h)])))))))));
  return section;
}
function balanceSection(rows) {
  const [head = [], ...body] = rows;
  const d = head.indexOf("Date"), b = head.indexOf("Balance");
  const latest = body.filter(r => r[b] && !isNaN(Date.parse(r[d]))).sort((x, y) => Date.parse(y[d]) - Date.parse(x[d]))[0];
  const section = el("section", {}, el("h2", { textContent: "In the LLC account" }));
  if (latest) section.append(el("p", { className: "big", textContent: wholeDollars(latest[b]) }), el("p", { className: "mut", textContent: "Last recorded " + latest[d] }));
  else section.append(el("p", { textContent: "No balance has been recorded yet." }));
  return section;
}
async function showHome() {
  const name = state.user && state.user.displayName;
  const content = [el("h1", { textContent: name ? "Welcome, " + name.split(" ")[0] : "Welcome" })];
  if (state.finance) {
    const [dues, balance] = DEMO ? [FARM_SAMPLE.dues, FARM_SAMPLE.balance]
      : await readTabs(CFG.financeSheetId, ["Dues!A1:Z", "'Bank balance'!A1:Z"]);
    content.push(el("div", { className: "pair" }, countdown(), balanceSection(balance)), duesSection(dues));
  } else {
    content.push(countdown());
  }
  content.push(el("p", { className: "mut", textContent: "The calendar, notes, to-dos and photos are still being built." }));
  if (!DEMO && ((CFG.financeSheetId && !state.finance) || (CFG.familySheetId && !state.family))) {
    content.push(el("p", { className: "mut" }, "Expected to see more? ",
      el("button", { type: "button", className: "link", textContent: "Choose the farm files again", onclick: pickSheets })));
  }
  show(content);
}
async function enter() {
  show([el("p", { textContent: "Opening the farm’s pages…" })]);
  try {
    await Promise.all([checkAccess(), loadUser()]);
    if (state.finance || state.family) await showHome();
    else showFirstTime(false);
  } catch (e) { fail(e); }
}

/* ---------- start ---------- */
$("sign-in").addEventListener("click", signIn);
$("sign-out").addEventListener("click", signOut);
if (DEMO) {
  $("demo-note").hidden = false;
  Object.assign(state, { user: FARM_SAMPLE.user, finance: DEMO !== "family", family: true });
  showHome();
} else if (READY) {
  const loaded = loadGoogle();
  if (restoreToken()) loaded.then(enter, fail);
  else loaded.catch(e => showLanding(e.message));
}
