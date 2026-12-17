import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@libsql/client";
import * as c from "../lib/core.js";

// The same tests run twice: on SQLite here, and on a real Postgres (PGlite) from pg.test.js.
async function fresh() {
  let db;
  if (process.env.TEST_DB === "pg") {
    const { PGlite } = await import("@electric-sql/pglite");
    const { pglite } = await import("../lib/pg.js");
    db = pglite(new PGlite({ parsers: { 20: Number, 1700: Number } }));
  } else {
    db = createClient({ url: ":memory:" });
  }
  await c.setup(db);
  const user = await c.register(db, { username: "ana", password: "password1" }, {});
  await c.createProject(db, { key: "home", name: "Home" });
  return { db, user };
}

test("signup needs the invite code; production without one is closed", async () => {
  const { db } = await fresh();
  const who = { username: "bo", password: "password1" };
  await assert.rejects(c.register(db, { ...who, invite: "no" }, { inviteCode: "yes" }), /invite/);
  await assert.rejects(c.register(db, who, { production: true }), /invite/);
  await c.register(db, { ...who, invite: "yes" }, { inviteCode: "yes", production: true });
});

test("login, sessions and lockout", async () => {
  const { db, user } = await fresh();
  assert.equal(await c.login(db, { username: "ANA", password: "password1" }), user);
  const { token } = await c.createSession(db, user);
  assert.equal((await c.sessionUser(db, token)).username, "ana");
  await c.endSession(db, token);
  assert.equal(await c.sessionUser(db, token), undefined);
  for (let i = 0; i < 10; i++) await assert.rejects(c.login(db, { username: "ana", password: "x" }), /Wrong/);
  await assert.rejects(c.login(db, { username: "ana", password: "password1" }), /Too many/);
});

test("issues are numbered, validated and logged", async () => {
  const { db, user } = await fresh();
  const a = await c.createIssue(db, user, 1, { title: "One", type: "Nope" });
  const b = await c.createIssue(db, user, 1, { title: "Two" });
  await c.updateIssue(db, user, b, { status: "Done", points: "", assignee_id: "999" });
  const issues = await c.rows(db, "SELECT * FROM issues ORDER BY num");
  assert.deepEqual(issues.map((i) => [i.num, i.type, i.status]), [[1, "Task", "To do"], [2, "Task", "Done"]]);
  assert.equal(issues[1].assignee_id, null);
  const last = await c.one(db, "SELECT body FROM events WHERE issue_id = ? ORDER BY id DESC", b);
  assert.equal(last.body, "moved it to Done");
  await c.deleteIssue(db, a);
  assert.equal((await c.rows(db, "SELECT * FROM issues")).length, 1);
});

test("one running sprint; unfinished work returns to backlog", async () => {
  const { db, user } = await fresh();
  await c.createSprint(db, 1);
  await c.createSprint(db, 1);
  const done = await c.createIssue(db, user, 1, { title: "d", sprint_id: 1, status: "Done" });
  const open = await c.createIssue(db, user, 1, { title: "o", sprint_id: 1 });
  await c.startSprint(db, 1);
  await assert.rejects(c.startSprint(db, 2), /running sprint/);
  await c.completeSprint(db, 1);
  const sprintOf = async (id) => (await c.one(db, "SELECT sprint_id FROM issues WHERE id = ?", id)).sprint_id;
  assert.equal(await sprintOf(done), 1);
  assert.equal(await sprintOf(open), null);
});

test("columns, subtasks and type changes", async () => {
  const { db, user } = await fresh();
  const parent = await c.createIssue(db, user, 1, { title: "p" });
  const child = await c.createIssue(db, user, 1, { title: "c", type: "Subtask", parent_id: parent });
  await c.updateProject(db, 1, { name: "Home", columns: "Ideas\nDoing\ndone\nDoing" });
  const project = await c.one(db, "SELECT * FROM projects");
  assert.deepEqual(c.statusesOf(project), ["Ideas", "Doing", "Done"]);
  assert.equal((await c.one(db, "SELECT status FROM issues WHERE id = ?", child)).status, "Ideas");
  await assert.rejects(c.updateIssue(db, user, parent, { type: "Subtask" }), /parent/);
  await c.updateIssue(db, user, parent, { type: "Epic" });
  const after = await c.one(db, "SELECT type, parent_id FROM issues WHERE id = ?", child);
  assert.deepEqual([after.type, after.parent_id], ["Task", null]);
});

test("links, files, mentions and password change", async () => {
  const { db, user } = await fresh();
  const bo = await c.register(db, { username: "bo", password: "password1" }, {});
  const a = await c.createIssue(db, user, 1, { title: "a" });
  await c.createIssue(db, user, 1, { title: "b" });
  await c.addLink(db, a, "is blocked by", "home-2");
  assert.deepEqual(await c.one(db, "SELECT from_id, to_id, kind FROM links"), { from_id: 2, to_id: 1, kind: "blocks" });
  await assert.rejects(c.addLink(db, a, "blocks", "HOME-1"), /another issue/);
  await assert.rejects(c.addFile(db, user, a, "big", Buffer.alloc(c.MAX_FILE + 1)), /2 MB/);
  await c.addFile(db, user, a, "n.txt", Buffer.from("hi"));
  await c.addComment(db, user, a, "look @bo.");
  assert.deepEqual((await c.rows(db, "SELECT user_id FROM notes")).map((n) => n.user_id), [bo]);
  const old = await c.createSession(db, user);
  const mine = await c.createSession(db, user);
  await assert.rejects(c.changePassword(db, user, { current: "nope", password: "password2" }, mine.token), /Wrong/);
  await c.changePassword(db, user, { current: "password1", password: "password2" }, mine.token);
  assert.equal(await c.sessionUser(db, old.token), undefined);
  assert.ok(await c.sessionUser(db, mine.token));
  await c.deleteIssue(db, a);
  assert.equal((await c.rows(db, "SELECT * FROM links")).length, 0);
});

test("burndown counts points finished by each day", () => {
  const DAY = 86_400_000;
  const issues = [{ points: 3, status: "Done", done_at: DAY / 2 }, { points: 1, status: "To do" }];
  const data = c.burndown({ started: 0, days: 2 }, issues, DAY * 1.5);
  assert.deepEqual(data.map((d) => [d.left, d.ideal]), [[4, 4], [1, 2], [1, 0]]);
});

test("descriptions keep formatting but lose anything that can run", async () => {
  const { db, user } = await fresh();
  const id = await c.createIssue(db, user, 1, { title: "d" });
  const dirty = '<p style="text-align: center; position: fixed"><strong>Hi</strong> <u>there</u><img src=x onerror=alert(1)></p>' +
    '<script>alert(1)</script><a href="javascript:alert(1)">x</a><h2 onclick="alert(1)">T</h2>';
  await c.updateIssue(db, user, id, { description: dirty });
  const { description, plain } = await c.one(db, "SELECT description, plain FROM issues WHERE id = ?", id);
  assert.doesNotMatch(description, /script|onerror|onclick|javascript|position|<img/);
  assert.match(description, /text-align:center.*<strong>Hi<\/strong> <u>there<\/u>/);
  assert.match(plain, /Hi there\s+x\s*T/);
  await c.updateIssue(db, user, id, { description: "<p></p>" });
  assert.equal((await c.one(db, "SELECT description FROM issues WHERE id = ?", id)).description, "");
});

test("the create form needs every starred field, and saves them all", async () => {
  const { db, user } = await fresh();
  await assert.rejects(c.submitIssue(db, user, 1, { title: "x", description: "<p> </p>" }), /a description, a type, a priority, an assignee, a due date/);
  assert.equal((await c.rows(db, "SELECT * FROM issues")).length, 0);
  const id = await c.submitIssue(db, user, 1,
    { title: "x", description: "<p>why</p>", type: "Bug", priority: "High", assignee_id: user, due: "2027-01-02", points: "5" });
  const i = await c.one(db, "SELECT * FROM issues WHERE id = ?", id);
  assert.deepEqual([i.description, i.assignee_id, i.due, i.points, i.priority], ["<p>why</p>", user, "2027-01-02", 5, "High"]);
  assert.equal((await c.rows(db, "SELECT * FROM events WHERE issue_id = ?", id)).length, 1);
});

test("board filters, column limits and old Done work", async () => {
  const DAY = 86_400_000;
  const issue = (status, more) => ({ status, title: "t", labels: "", updated: 0, ...more });
  const list = [issue("Done", { done_at: 0 }), issue("Done", { done_at: 29 * DAY }), issue("To do", { priority: "High", assignee_id: 2 })];
  const view = c.boardView(list, { hideOld: true }, 30 * DAY);
  assert.deepEqual([view.shown.length, view.hidden, view.totals.Done], [2, 1, 2]);
  const mine = c.boardView(list, { who: 2, priority: "High" });
  assert.deepEqual([mine.shown.length, mine.totals.Done], [1, 2]);
  assert.equal(c.daysLeft({ started: 0, days: 14 }, 13 * DAY), 1);

  const { db } = await fresh();
  await c.updateProject(db, 1, { columns: "Doing", "limit:Doing": "2", "limit:Gone": "4" });
  assert.deepEqual(c.limitsOf(await c.one(db, "SELECT * FROM projects")), { Doing: 2 });
});

test("drag order, bulk changes and sprint goal", async () => {
  const { db, user } = await fresh();
  const ids = [];
  for (const title of ["a", "b", "c"]) ids.push(await c.createIssue(db, user, 1, { title }));
  const order = async (status) =>
    (await c.rows(db, `SELECT i.title FROM issues i WHERE status = ? ORDER BY ${c.CARD_ORDER}`, status)).map((r) => r.title).join("");
  await c.placeIssue(db, user, ids[2], "To do", ids[0]);
  assert.equal(await order("To do"), "cab");
  await c.placeIssue(db, user, ids[2], "To do", ids[1]);
  assert.equal(await order("To do"), "acb");
  await c.placeIssue(db, user, ids[0], "To do", null);
  assert.equal(await order("To do"), "cba");

  await c.bulkUpdate(db, user, 1, ids.slice(0, 2), { status: "Done", assignee_id: String(user), title: "no" });
  assert.equal(await order("Done"), "ba");
  await c.bulkUpdate(db, user, 999, ids, { status: "To do" });
  assert.equal(await order("Done"), "ba");

  await c.createSprint(db, 1);
  await c.startSprint(db, 1, 7, "Ship it");
  assert.equal((await c.one(db, "SELECT goal FROM sprints")).goal, "Ship it");
});

test("backlog ranking, usual sprint size and requests", async () => {
  const { db, user } = await fresh();
  await c.createSprint(db, 1);
  const ids = [];
  for (const title of ["a", "b", "c"]) ids.push(await c.createIssue(db, user, 1, { title }));
  const order = async (sprint) => (await c.rows(db,
    `SELECT i.title FROM issues i WHERE i.sprint_id IS NOT DISTINCT FROM ? ORDER BY ${c.CARD_ORDER}`, sprint)).map((r) => r.title).join("");
  await c.placeInBacklog(db, user, ids[2], null, ids[0]);
  assert.equal(await order(null), "cab");
  await c.placeInBacklog(db, user, ids[1], 1, null);
  await c.placeInBacklog(db, user, ids[0], 1, ids[1]);
  assert.deepEqual([await order(1), await order(null)], ["ab", "c"]);

  assert.equal(await c.usualPoints(db, 1), 0);
  await c.updateIssue(db, user, ids[0], { points: "8", status: "Done" });
  await c.startSprint(db, 1);
  await c.completeSprint(db, 1);
  assert.equal(await c.usualPoints(db, 1), 8);

  const bo = await c.register(db, { username: "bo", password: "password1" }, {});
  await c.createRequest(db, bo, 1, { title: "Dark mode", asked_by: "a customer" });
  await c.createRequest(db, bo, 1, { title: "Fax support" });
  await assert.rejects(c.declineRequest(db, 2, "  "), /reason/);
  await c.declineRequest(db, 2, "Nobody uses fax");
  await c.acceptRequest(db, user, 1, ids[2]);
  await c.declineRequest(db, 1, "too late");
  assert.deepEqual((await c.rows(db, "SELECT state FROM requests ORDER BY id")).map((r) => r.state), ["accepted", "declined"]);
  assert.equal((await c.one(db, "SELECT body FROM notes WHERE user_id = ?", bo)).body, "Your request was accepted");
});

test("deleting a sprint keeps its tasks and refuses a running one", async () => {
  const { db, user } = await fresh();
  await c.createSprint(db, 1); await c.createSprint(db, 1);
  const id = await c.createIssue(db, user, 1, { title: "kept", sprint_id: 1, status: "Done" });
  await c.startSprint(db, 1);
  await assert.rejects(c.deleteSprint(db, 1), /Complete the running sprint/);
  await c.completeSprint(db, 1);
  await c.deleteSprint(db, 1);
  await c.deleteSprint(db, 2); // one that never started
  assert.equal((await c.rows(db, "SELECT * FROM sprints")).length, 0);
  assert.deepEqual(await c.one(db, "SELECT sprint_id, status FROM issues WHERE id = ?", id), { sprint_id: null, status: "Done" });
  await assert.rejects(c.deleteSprint(db, 1), /already gone/);
  assert.equal(await c.usualPoints(db, 1), 0);
});

test("project settings save one card at a time, and a project can be deleted with its key", async () => {
  const { db, user } = await fresh();
  const key = (await c.one(db, "SELECT key FROM projects WHERE id = 1")).key;
  const before = (await c.one(db, "SELECT statuses FROM projects WHERE id = 1")).statuses;
  await c.updateProject(db, 1, { name: "Renamed", description: "  Our app  ", sprint_days: "99", hide_days: "0" });
  const p = await c.one(db, "SELECT * FROM projects WHERE id = 1");
  assert.deepEqual([p.name, p.description, p.sprint_days, p.hide_days, p.statuses], ["Renamed", "Our app", 60, 14, before]);
  await c.updateProject(db, 1, { columns: "Ideas\nDoing", "limit:Doing": "3" });
  assert.equal((await c.one(db, "SELECT name FROM projects WHERE id = 1")).name, "Renamed");

  await c.createProject(db, { key: "OTH", name: "Other" });
  await c.createIssue(db, user, 1, { title: "mine" });
  const keep = await c.createIssue(db, user, 2, { title: "theirs" });
  await c.createSprint(db, 1);
  await assert.rejects(c.deleteProject(db, 1, "nope"), /Type /);
  await c.deleteProject(db, 1, key.toLowerCase());
  assert.equal((await c.rows(db, "SELECT * FROM issues WHERE project_id = 1")).length, 0);
  assert.equal((await c.rows(db, "SELECT * FROM sprints")).length, 0);
  assert.ok(await c.one(db, "SELECT 1 FROM issues WHERE id = ?", keep));
  assert.equal((await c.rows(db, "SELECT * FROM projects")).length, 1);
});

test("export lists every issue with readable names", async () => {
  const { db, user } = await fresh();
  await c.createIssue(db, user, 1, { title: "=cmd()", priority: "High" });
  const [row] = await c.exportRows(db, await c.one(db, "SELECT * FROM projects WHERE id = 1"));
  assert.deepEqual([row.title, row.priority, row.reporter], ["=cmd()", "High", "ana"]);
});

test("expenses split to the cent, repeat every month and settle up", async () => {
  const f = await import("../lib/finance.js");
  const { db, user } = await fresh();
  const bo = await c.register(db, { username: "bo", password: "password1" }, {});
  const cy = await c.register(db, { username: "cy", password: "password1" }, {});
  const now = Date.parse("2026-03-31T12:00:00Z");
  const base = { title: "Vercel", amount: "6", cycle: "monthly", date: "2026-01-31", category: "Hosting", paid_by: String(user), who: [String(user), String(bo), String(cy)] };

  assert.deepEqual(f.splitEvenly(1000, 3), [334, 333, 333]);
  assert.deepEqual(f.charges({ cycle: "monthly", started: "2026-01-31" }, now), ["2026-01-31", "2026-02-28", "2026-03-31"]);
  assert.deepEqual(f.charges({ cycle: "monthly", started: "2026-01-31", ended: "2026-02-28" }, now).length, 2);
  await assert.rejects(f.addExpense(db, user, { ...base, amount: "-4" }), /amount/);
  await assert.rejects(f.addExpense(db, user, { ...base, who: [] }), /at least one/);
  await assert.rejects(f.addExpense(db, user, { ...base, shares: { [user]: "1", [bo]: "1", [cy]: "1" } }), /add up to 3.00/);
  await assert.rejects(f.addExpense(db, user, base, { name: "x.exe", data: Buffer.from("x") }), /PDF or a photo/);
  assert.equal((await c.rows(db, "SELECT * FROM expenses")).length, 0);

  const id = await f.addExpense(db, user, base, { name: "r.pdf", data: Buffer.from("receipt") });
  let all = await f.load(db);
  assert.equal(all.expenses[0].receipts.length, 1);
  const net = f.balances(all.expenses, all.settlements, now);
  assert.deepEqual([net.get(user), net.get(bo), net.get(cy)], [1200, -600, -600]); // three charges of $6, split three ways
  assert.deepEqual(f.payments(net).map((p) => [p.to, p.amount]), [[user, 600], [user, 600]]);
  await f.settle(db, { from: bo, to: user, amount: "6" });
  all = await f.load(db);
  assert.equal(f.balances(all.expenses, all.settlements, now).get(bo), 0);
  assert.equal(f.spending(all.expenses, 3, now).months.at(-1).total, 600);

  await f.addExpense(db, user, { ...base, title: "Netlify", date: "2026-03-01" });
  const titles = f.tips((await f.load(db)).expenses, now).map((t) => t.title);
  assert.ok(titles.includes("2 hosting subscriptions"), titles.join());
  await f.stopExpense(db, id, now);
  assert.equal((await f.load(db)).expenses.filter((e) => f.isRunning(e, now)).length, 1);
  await f.removeExpense(db, id);
  assert.equal((await c.rows(db, "SELECT * FROM shares WHERE expense_id = ?", id)).length, 0);
  assert.equal((await c.rows(db, "SELECT * FROM receipts")).length, 0);
});

test("other currencies are converted to SGD and the shares still add up", async () => {
  const f = await import("../lib/finance.js");
  const { db, user } = await fresh();
  const bo = await c.register(db, { username: "bo", password: "password1" }, {});
  const base = { title: "Vercel", amount: "6", currency: "USD", cycle: "once", date: "2026-01-05", paid_by: String(user), who: [String(user), String(bo)] };
  const asked = [];
  const getRate = async (currency, day) => (asked.push(`${currency} ${day}`), 1.3027);
  await f.addExpense(db, user, base, null, { getRate });
  await f.addExpense(db, user, { ...base, shares: { [user]: "6", [bo]: "0" } }, null, { getRate });
  await assert.rejects(f.addExpense(db, user, base, null, { getRate: async () => { throw new Error("offline"); } }), /exchange rate/);
  await f.addExpense(db, user, { ...base, currency: "SGD" }, null, { getRate: async () => assert.fail("SGD needs no rate") });
  const { expenses } = await f.load(db);
  const [sgd, custom, equal] = expenses;
  assert.deepEqual([equal.amount, equal.original, equal.currency], [782, 600, "USD"]);
  assert.deepEqual(equal.shares.map((s) => s.amount), [391, 391]);
  assert.deepEqual(custom.shares.map((s) => s.amount), [782, 0]);
  assert.equal(sgd.amount, 600);
  assert.equal(asked[0], "USD 2026-01-05");
});
