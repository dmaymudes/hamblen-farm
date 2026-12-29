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
    amounts(["Category", ...spending.years], [...spending.rows, ["Total", ...spending.total]], ["Total"]), historyDetails(spending.history));
  return section;
}
function historyDetails(history) {
  const years = history.rows.map(r => r[0]).filter(y => y !== "All years");
  const table = amounts(["Year", "Total", ...history.columns], history.rows, ["All years"]);
  table.classList.add("history");
  table.tabIndex = 0; // lets a keyboard scroll it sideways
  table.setAttribute("role", "region");
  table.setAttribute("aria-label", "Spending in every year");
  return el("details", { className: "more" }, el("summary", { textContent: "Every year since " + years.at(-1) }), table);
}
function budgetSection(budget) {
  const section = el("section", {}, el("h2", { textContent: "Budget for " + budget.year }));
  if (budget.draft) section.append(el("p", { className: "note", textContent: "Draft. Only you can see this. To show it to the other owners, change “Show to all owners?” to Yes on the finance sheet’s Budget tab." }));
  section.append(amounts(["Category", "Budget", "Spent so far", "Spent in " + (budget.year - 1)], budget.lines, ["Expected costs", "Total"]));
  return section;
}
function barnSection(barns) {
  const section = el("section", {}, el("h2", { textContent: "Barn project" }),
    el("p", { className: "mut", textContent: "Work on the barns runs over several years and is not part of the yearly budget." }));
  if (barns.years.length) section.append(amounts(["Year", "Spent"], [...barns.years, ["Total so far", barns.total]], ["Total so far"]));
  else section.append(el("p", { textContent: "Nothing has been spent yet." }));
  return section;
}
function billSection(choices) {
  const today = new Date(), pad = n => String(n).padStart(2, "0");
  const field = (label, input, hint) => el("label", {}, el("span", { textContent: label }), input, ...(hint ? [el("small", { textContent: hint })] : []));
  const pick = (name, options) => el("select", { name, required: true }, el("option", { value: "", textContent: "Choose…" }), ...options.map(o => el("option", { value: o, textContent: o })));
  const status = el("p", { className: "status" });
  status.setAttribute("role", "status");
  const save = el("button", { type: "submit", textContent: "Save the bill" });
  const form = el("form", {},
    field("Date of the bill", el("input", { type: "date", name: "date", required: true, value: [today.getFullYear(), pad(today.getMonth() + 1), pad(today.getDate())].join("-") })),
    field("Who was paid", el("input", { name: "payee", required: true, maxLength: 100, autocomplete: "off" })),
    field("Amount", el("input", { name: "amount", required: true, inputMode: "decimal", autocomplete: "off", placeholder: "125.50" })),
    field("Category", pick("category", choices.categories)),
    field("Who paid it", pick("paidBy", choices.paidBy), "LLC account, or the owner who paid it directly"),
    field("Check number (optional)", el("input", { name: "check", maxLength: 40, autocomplete: "off" })),
    field("What it was for (optional)", el("input", { name: "note", maxLength: 300, autocomplete: "off" })),
    save, status);
  const say = (text, bad) => { status.textContent = text; status.classList.toggle("bad", !!bad); };

  let similar = null; // the bill the server said is already recorded
  form.addEventListener("input", () => { if (similar) { similar = null; save.textContent = "Save the bill"; say(""); } });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const bill = Object.fromEntries(new FormData(form));
    save.disabled = true;
    say("Saving…");
    try {
      const response = await fetch("api/bills", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...bill, evenIfSimilar: similar !== null }) });
      const answer = response.type === "opaqueredirect" ? {} : await response.json().catch(() => ({}));
      if (response.status === 201) {
        const thanks = "Saved: " + bill.payee + ", $" + bill.amount.replace(/[$\s]/g, "") + "." + (answer.countsToward === "Dues" ? " It counts toward " + bill.paidBy + "’s dues." : "");
        await start();
        const next = document.querySelector("#add-bill");
        next.open = true;
        next.querySelector(".status").textContent = thanks;
        next.scrollIntoView();
        return;
      }
      if (response.status === 409) {
        similar = bill;
        save.textContent = "Save it anyway";
        say("A bill with the same date, payee and amount is already recorded. Save it again only if there were really two.", true);
      } else if (answer.problem) say(answer.problem, true);
      else if (response.type === "opaqueredirect" || response.status === 401) say("Your sign-in ran out, so this was not saved. Reload the page, sign in, and enter it again.", true);
      else say("This was not saved. Try again in a few minutes. If it keeps happening, pass on this code: " + (answer.code || response.status) + ".", true);
    } catch (e) { say("Couldn’t reach the site, so this may not have been saved. Check your connection and try again. If it was saved, you’ll be told.", true); }
    save.disabled = false;
  });
  return el("details", { id: "add-bill" }, el("summary", { textContent: "Add a bill" }), form);
}
/** To-dos and notes, for everyone who is signed in. They load by themselves, like the photos. */
function listsSection() {
  const todos = el("section", { className: "list" }), notes = el("section", { className: "list" });
  const both = el("div", { className: "lists" }, todos, notes);
  const RECENT_NOTES = 5;
  let busy = false, showDone = false, showOlder = false;

  const statusLine = () => { const p = el("p", { className: "status" }); p.setAttribute("role", "status"); return p; };
  const status = { todo: statusLine(), note: statusLine() };
  const say = (kind, text, bad) => { status[kind].textContent = text; status[kind].classList.toggle("bad", !!bad); };

  /** Sends one change and shows the lists as they are afterwards. Returns whether it was saved. */
  async function send(change) {
    if (busy) return false;
    busy = true;
    say("todo", ""); say("note", "");
    say(change.kind, "Saving…");
    let saved = false;
    try {
      const response = await fetch("api/lists", { method: "POST", redirect: "manual", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const answer = response.type === "opaqueredirect" ? {} : await response.json().catch(() => ({}));
      if (answer.todos) show(answer);
      saved = response.ok && !!answer.todos;
      if (saved) say(change.kind, { add: "Added.", done: "Marked as done.", reopen: "Back on the list.", remove: "Removed." }[change.action]);
      else if (answer.problem) say(change.kind, answer.problem, true);
      else if (response.type === "opaqueredirect" || response.status === 401) say(change.kind, "Your sign-in ran out, so this was not saved. Copy anything you typed, then reload the page.", true);
      else say(change.kind, "This may not have been saved. Reload the page to check. If it keeps happening, pass on this code: " + (answer.code || response.status) + ".", true);
    } catch (e) { say(change.kind, "Couldn’t reach the site, so this may not have been saved. Check your connection, then reload the page.", true); }
    busy = false;
    return saved;
  }

  /** The first press asks, the second one removes. */
  function removeButton(kind, item) {
    const button = el("button", { type: "button", className: "quiet", textContent: "Remove" });
    button.setAttribute("aria-label", "Remove: " + item.text.slice(0, 80));
    let asked = false;
    button.addEventListener("click", () => {
      if (asked) return send({ kind, action: "remove", row: item.row, text: item.text });
      asked = true;
      button.textContent = "Yes, remove it";
      button.setAttribute("aria-label", "Yes, remove: " + item.text.slice(0, 80));
    });
    button.addEventListener("blur", () => { asked = false; button.textContent = "Remove"; button.setAttribute("aria-label", "Remove: " + item.text.slice(0, 80)); });
    return button;
  }
  const signed = (by, on) => [by, on].filter(Boolean).join(", ");
  function todoItem(t) {
    const box = el("input", { type: "checkbox", checked: t.done });
    box.addEventListener("change", async () => {
      const wanted = box.checked;
      if (!await send({ kind: "todo", action: wanted ? "done" : "reopen", row: t.row, text: t.text })) box.checked = !wanted;
    });
    const detail = t.done ? "Done" + (t.doneBy ? " by " + t.doneBy : "") + (t.doneOn ? ", " + t.doneOn : "") : signed(t.by && "Added by " + t.by, t.on);
    return el("li", {}, el("label", {}, box, el("span", {}, t.text, el("small", { textContent: detail }))), ...(t.removable ? [removeButton("todo", t)] : []));
  }
  const noteItem = n => el("li", {}, el("div", {}, el("p", { className: "text", textContent: n.text }), el("small", { textContent: signed(n.by, n.on) })), ...(n.removable ? [removeButton("note", n)] : []));
  function more(title, open, remember, items) {
    const node = el("details", { className: "more", open }, el("summary", { textContent: title }), el("ul", {}, ...items));
    node.addEventListener("toggle", () => remember(node.open));
    return node;
  }

  function addForm(kind, button, ...inputs) {
    const form = el("form", {}, ...inputs, el("button", { type: "submit", textContent: button }));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (await send({ kind, action: "add", ...Object.fromEntries(new FormData(form)) })) form.reset();
    });
    return form;
  }
  const who = el("select", { name: "for" });
  const todoForm = addForm("todo", "Add to-do",
    el("label", { className: "wide" }, el("span", { textContent: "What needs doing" }), el("input", { name: "text", required: true, maxLength: 300, autocomplete: "off" })),
    el("label", {}, el("span", { textContent: "Who it’s for" }), who));
  const noteForm = addForm("note", "Add note",
    el("label", { className: "wide" }, el("span", { textContent: "What’s happening at the farm" }), el("textarea", { name: "text", required: true, maxLength: 2000, rows: 3 })));
  const openList = el("div"), noteList = el("div");

  function show(data) {
    const chosen = who.value;
    who.replaceChildren(...["", ...data.people].map(name => el("option", { value: name, textContent: name || "Anyone" })));
    who.value = data.people.includes(chosen) ? chosen : "";

    const open = data.todos.filter(t => !t.done), done = data.todos.filter(t => t.done).reverse();
    const names = [...new Set(open.map(t => t.for))].sort((a, b) => (a !== "") - (b !== "") || a.localeCompare(b)); // "anyone" comes first
    openList.replaceChildren(...names.flatMap(name => [el("h3", { textContent: name ? "For " + name : "For anyone" }), el("ul", {}, ...open.filter(t => t.for === name).map(todoItem))]));
    if (!open.length) openList.append(el("p", { textContent: "Nothing to do right now." }));
    if (done.length) openList.append(more("Done (" + done.length + ")", showDone, value => { showDone = value; }, done.map(todoItem)));

    noteList.replaceChildren(data.notes.length ? el("ul", {}, ...data.notes.slice(0, RECENT_NOTES).map(noteItem)) : el("p", { textContent: "No notes yet." }));
    const older = data.notes.slice(RECENT_NOTES);
    if (older.length) noteList.append(more("Older notes (" + older.length + ")", showOlder, value => { showOlder = value; }, older.map(noteItem)));
  }

  todos.append(el("h2", { textContent: "To-dos" }), el("p", { className: "mut", textContent: "Loading…" }));
  notes.append(el("h2", { textContent: "Notes" }));
  fetch("api/lists", { redirect: "manual" }).then(async response => {
    const data = await response.json();
    if (!response.ok) throw new Error(data.code || response.status);
    show(data);
    todos.replaceChildren(todos.firstChild, openList, todoForm, status.todo);
    notes.append(el("p", { className: "mut", textContent: "Everyone who can sign in sees the to-dos and notes." }), noteForm, status.note, noteList);
  }).catch(e => {
    notes.remove();
    todos.replaceChildren(el("h2", { textContent: "To-dos and notes" }), el("p", { textContent: "These could not load. Try again in a few minutes. If it keeps happening, pass on this code: " + e.message + "." }));
  });
  return both;
}
let lists = null; // kept when the page is drawn again after a bill is saved, so a half-written note isn't lost
/** The photos load by themselves, so a problem with them never holds up the rest of the page. */
function photosSection() {
  const section = el("section", { hidden: true }, el("h2", { textContent: "Photos" }));
  const show = content => { section.append(content); section.hidden = false; };
  fetch("api/photos", { redirect: "manual" }).then(async response => {
    const photos = await response.json();
    if (!response.ok) throw new Error(photos.code || response.status);
    if (photos.length) show(el("div", { className: "photos" }, ...photos.map(p => {
      const address = "api/photos/" + p.id;
      return el("figure", {}, el("a", { href: address + "/large" }, el("img", { src: address + "/small", alt: p.caption, loading: "lazy" })), el("figcaption", { className: "mut", textContent: p.caption }));
    })));
  }).catch(e => show(el("p", { textContent: "The photos could not load. Try again in a few minutes. If it keeps happening, pass on this code: " + e.message + "." })));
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
    content.push(el("div", { className: "pair" }, countdown(), balanceSection(data.balance)), billSection(data.billChoices), lists ??= listsSection(), duesSection(data.dues));
    if (data.budget) content.push(budgetSection(data.budget));
    content.push(spendingSection(data.spending), barnSection(data.spending.barns));
  }
  else content.push(countdown(), lists ??= listsSection());
  content.push(photosSection());
  content.push(el("p", { className: "mut", textContent: "The calendar is still being built." }));
  page.replaceChildren(...content);
}
start();
