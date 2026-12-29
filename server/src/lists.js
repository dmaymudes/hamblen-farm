// The shared to-dos and notes. They have a Google Sheet of their own, because family may see them and must never reach the finance sheet.
import { listPeople, readPeople } from "./access.js";
import { appendRow, readRanges, writeCells } from "./google.js";
import { Problem } from "./problem.js";

const TABS = {
  todo: { name: "To-dos", columns: ["To-do", "For", "Added by", "Added on", "Done by", "Done on", "Removed by"], text: "To-do", by: "Added by" },
  note: { name: "Notes", columns: ["Note", "Written by", "Written on", "Removed by"], text: "Note", by: "Written by" }
};
const LONGEST = { todo: 300, note: 2000 };
const range = tab => `'${tab.name}'!A1:Z`;
const trimmed = value => String(value ?? "").trim();
const CHANGED = "The list has changed since you opened it. It’s up to date now, so please try again.";

/** Today at the farm, the way Sheets stores a date: days since 12/30/1899. */
function today() {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(Date.now());
  return Date.parse(day + "T00:00:00Z") / 86400000 + 25569;
}

/** Every row that has text and wasn't removed. "row" is its row number in the sheet. */
function parse(tab, [head = [], ...rows]) {
  const missing = tab.columns.filter(c => !head.includes(c));
  if (missing.length) throw new Problem("notes-sheet-columns", "missing " + missing.join(", "));
  const items = rows.map((r, i) => ({ row: i + 2, ...Object.fromEntries(tab.columns.map(c => [c, trimmed(r[head.indexOf(c)])])) }));
  return { head, items: items.filter(item => item[tab.text] && !item["Removed by"]) };
}

// Always read fresh: the short cache is separate in each copy of the server, so something just added could seem to vanish.
async function read(env) {
  const [todo, note] = await readRanges(env, env.NOTES_SHEET_ID, [range(TABS.todo), range(TABS.note)], { fresh: true });
  return { todo: parse(TABS.todo, todo), note: parse(TABS.note, note) };
}

const owners = async env => listPeople(await readPeople(env)).filter(p => p.role === "owner").map(p => p.name);
const mayRemove = (tab, item, person) => person.role === "owner" || item[tab.by] === person.name;

export async function showLists(env, person) {
  const [{ todo, note }, people] = await Promise.all([read(env), owners(env)]);
  return {
    people,
    todos: todo.items.map(t => ({
      row: t.row, text: t["To-do"], for: t.For, by: t["Added by"], on: t["Added on"],
      done: !!(t["Done by"] || t["Done on"]), doneBy: t["Done by"], doneOn: t["Done on"], removable: mayRemove(TABS.todo, t, person)
    })),
    notes: note.items.reverse().map(n => ({ row: n.row, text: n.Note, by: n["Written by"], on: n["Written on"], removable: mayRemove(TABS.note, n, person) }))
  };
}

/** Makes one change. Returns null when it is saved, or { status, problem } with a sentence for the person. */
export async function changeLists(env, input, person) {
  const kind = Object.hasOwn(TABS, input.kind) ? input.kind : null, tab = TABS[kind];
  const refuse = (problem, status = 400) => ({ status, problem });
  if (!tab || typeof input.text !== "string") return refuse("That could not be read. Reload the page and try again.");

  if (input.action === "add") {
    const text = kind === "todo" ? input.text.replace(/\s+/g, " ").trim() : input.text.replace(/\r\n?/g, "\n").trim();
    if (!text) return refuse(kind === "todo" ? "Enter what needs doing." : "Write something first.");
    if (text.length > LONGEST[kind]) return refuse(`That is too long. The limit is ${LONGEST[kind]} characters.`);
    if (kind === "todo" && input.for && !(await owners(env)).includes(input.for)) return refuse("Choose who it’s for.");
    const { head } = (await read(env))[kind];
    const values = kind === "todo" ? { "To-do": text, For: input.for || null, "Added by": person.name, "Added on": today() }
      : { Note: text, "Written by": person.name, "Written on": today() };
    await appendRow(env, env.NOTES_SHEET_ID, range(tab), head.map(h => values[h] ?? null));
    return null;
  }

  // A row number alone could point at the wrong row if someone sorted the sheet, so the text has to match as well.
  const { head, items } = (await read(env))[kind];
  const item = items.find(i => i.row === input.row && i[tab.text] === input.text);
  if (!item) return refuse(CHANGED, 409);
  let changes;
  if (input.action === "remove") {
    if (!mayRemove(tab, item, person)) return refuse("Only an owner or the person who wrote it can remove it.", 403);
    changes = { "Removed by": person.name }; // the row stays in the sheet, so a mistake can be put right there
  }
  else if (kind === "todo" && input.action === "done") {
    if (item["Done by"] || item["Done on"]) return null; // someone else was first, and keeps the credit
    changes = { "Done by": person.name, "Done on": today() };
  }
  else if (kind === "todo" && input.action === "reopen") changes = { "Done by": "", "Done on": "" };
  else return refuse("That could not be read. Reload the page and try again.");
  await writeCells(env, env.NOTES_SHEET_ID, Object.entries(changes).map(([column, value]) =>
    ({ range: `'${tab.name}'!${String.fromCharCode(65 + head.indexOf(column))}${item.row}`, values: [[value]] })));
  return null;
}
