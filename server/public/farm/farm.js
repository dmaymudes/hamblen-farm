"use strict";
// Shows what the server sends. The server decides what each person may see.
function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const page = document.getElementById("page");
const wholeDollars = s => String(s).replace(/\.00$/, "");

function message(title, text) {
  page.replaceChildren(el("h1", { textContent: title }), el("p", { textContent: text }));
}
function countdown() {
  const now = new Date(), today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  let year = now.getFullYear();
  if (Date.UTC(year, 6, 4) < today) year++;
  const days = Math.round((Date.UTC(year, 6, 4) - today) / 86400000);
  return el("section", {}, el("h2", { textContent: "Until the Fourth of July" }),
    el("p", { className: "big", textContent: days === 0 ? "It’s today" : days === 1 ? "1 day" : days + " days" }));
}
function balanceSection(balance) {
  const section = el("section", {}, el("h2", { textContent: "In the LLC account" }));
  if (balance) section.append(el("p", { className: "big", textContent: wholeDollars(balance.Balance) }), el("p", { className: "mut", textContent: "Last recorded " + balance.Date }));
  else section.append(el("p", { textContent: "No recent balance has been recorded." }));
  return section;
}
function duesSection(dues) {
  if (!dues.length) return el("section", {}, el("h2", { textContent: "Dues" }), el("p", { textContent: "No dues have been set yet." }));
  const years = dues.map(d => Number(d.Year)), thisYear = new Date().getFullYear();
  const year = years.includes(thisYear) ? thisYear : Math.max(...years);
  const columns = Object.keys(dues[0]).filter(c => c !== "Year");
  const cell = (tag, c, text) => el(tag, { className: c === "Owner" ? "" : "num", textContent: text });
  return el("section", {}, el("h2", { textContent: "Dues for " + year }), el("div", { className: "scroll" }, el("table", {},
    el("thead", {}, el("tr", {}, ...columns.map(c => cell("th", c, c)))),
    el("tbody", {}, ...dues.filter(d => Number(d.Year) === year)
      .map(d => el("tr", {}, ...columns.map(c => cell("td", c, wholeDollars(d[c])))))))));
}
/** A table whose first column is text and whose other columns are amounts. "strong" names rows to set in bold. */
function amounts(columns, rows, strong = []) {
  const cells = (tag, row) => row.map((text, i) => el(tag, { className: i ? "num" : "", textContent: text }));
  return el("div", { className: "scroll" }, el("table", { className: "amounts" },
    el("thead", {}, el("tr", {}, ...cells("th", columns))),
    el("tbody", {}, ...rows.map(r => el("tr", { className: strong.includes(r[0]) ? "strong" : "" }, ...cells("td", r))))));
}
function spendingSection(spending) {
  const section = el("section", {}, el("h2", { textContent: "Where the money went" }));
  if (!spending.years.length) section.append(el("p", { textContent: "No spending has been recorded yet." }));
  else section.append(el("p", { className: "mut", textContent: "Bills recorded so far. Barn work is listed separately below." }),
    amounts(["Category", ...spending.years], [...spending.rows, ["Total", ...spending.total]], ["Total"]));
  return section;
}
function budgetSection(budget) {
  const section = el("section", {}, el("h2", { textContent: "Budget for " + budget.year }));
  if (budget.draft) section.append(el("p", { className: "note", textContent: "Draft. Only you can see this. To show it to the other owners, change “Show to all owners?” to Yes on the finance sheet’s Budget tab." }));
  section.append(amounts(["Category", "Budget", "Spent so far", "Spent in " + (budget.year - 1)], budget.lines, ["Total"]));
  return section;
}
function barnSection(barns) {
  const section = el("section", {}, el("h2", { textContent: "Barn project" }),
    el("p", { className: "mut", textContent: "Work on the barns runs over several years and is not part of the yearly budget." }));
  if (barns.years.length) section.append(amounts(["Year", "Spent"], [...barns.years, ["Total so far", barns.total]], ["Total so far"]));
  else section.append(el("p", { textContent: "Nothing has been spent yet." }));
  return section;
}
async function start() {
  let response;
  try { response = await fetch("api/home", { redirect: "manual" }); }
  catch (e) { return message("Can’t reach the farm’s pages", "Check your connection, then reload the page."); }
  // An expired sign-in answers with a redirect to the login page, which only a full page load can follow.
  if (response.type === "opaqueredirect") return location.reload();
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) return message("You’re signed out", "Reload the page to sign in again.");
  if (response.status === 403) return message("You’re not on the list yet", "You signed in as " + data.email + ". Ask the person who invited you to add this address, or sign out and use another one.");
  if (!response.ok) return message("Something went wrong", "The farm’s pages could not load. Try again in a few minutes. If it keeps happening, pass on this code: " + (data.code || response.status) + ".");

  document.getElementById("who").textContent = data.name;
  const content = [el("h1", { textContent: "Welcome, " + data.name })];
  if (data.role === "owner") {
    content.push(el("div", { className: "pair" }, countdown(), balanceSection(data.balance)), duesSection(data.dues));
    if (data.budget) content.push(budgetSection(data.budget));
    content.push(spendingSection(data.spending), barnSection(data.spending.barns));
  }
  else content.push(countdown());
  content.push(el("p", { className: "mut", textContent: "The calendar, notes, to-dos and photos are still being built." }));
  page.replaceChildren(...content);
}
start();
