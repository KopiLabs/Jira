// All data rules live here. Every function takes the db client first, so tests can use :memory:.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { cleanHtml, toHtml, plainText } from "./html.js";

export const STATUSES = ["To do", "In progress", "In review", "Done"];
export const TYPES = ["Task", "Story", "Bug", "Epic", "Subtask"];
export const LINK_KINDS = ["blocks", "is blocked by", "relates to", "duplicates"];
export const MAX_FILE = 2 * 1024 * 1024;
export const PRIORITIES = ["Highest", "High", "Medium", "Low"];

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sprints (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, name TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'planned');
CREATE TABLE IF NOT EXISTS issues (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, num INTEGER NOT NULL,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, priority TEXT NOT NULL,
  status TEXT NOT NULL, assignee_id INTEGER, reporter_id INTEGER NOT NULL, sprint_id INTEGER, parent_id INTEGER,
  points INTEGER, due TEXT, labels TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, updated INTEGER NOT NULL,
  UNIQUE (project_id, num));
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  kind TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS links (id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  kind TEXT NOT NULL, UNIQUE (from_id, to_id, kind));
CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL, name TEXT NOT NULL,
  size INTEGER NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, issue_id INTEGER NOT NULL,
  body TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, user_id INTEGER NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL, asked_by TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
  reason TEXT, issue_id INTEGER, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS expenses (id INTEGER PRIMARY KEY, title TEXT NOT NULL, amount INTEGER NOT NULL, cycle TEXT NOT NULL,
  started TEXT NOT NULL, ended TEXT, category TEXT NOT NULL, paid_by INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL, reviewed INTEGER NOT NULL, created INTEGER NOT NULL,
  currency TEXT NOT NULL, original INTEGER NOT NULL, rate REAL NOT NULL);
CREATE TABLE IF NOT EXISTS shares (id INTEGER PRIMARY KEY, expense_id INTEGER NOT NULL, user_id INTEGER NOT NULL, amount INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS receipts (id INTEGER PRIMARY KEY, expense_id INTEGER NOT NULL, name TEXT NOT NULL, data BLOB NOT NULL,
  created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settlements (id INTEGER PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  amount INTEGER NOT NULL, created INTEGER NOT NULL);
`;

// Columns added after the first version, so an existing database keeps working.
const ADDED = [["issues", "start", "TEXT"], ["issues", "done_at", "INTEGER"], ["projects", "statuses", "TEXT"],
  ["sprints", "started", "INTEGER"], ["sprints", "ended", "INTEGER"], ["sprints", "days", "INTEGER"],
  ["issues", "plain", "TEXT"],
  ["projects", "limits", "TEXT"],
  ["issues", "rank", "REAL"], ["sprints", "goal", "TEXT"],
  ["projects", "description", "TEXT"], ["projects", "sprint_days", "INTEGER"], ["projects", "hide_days", "INTEGER"]];

// The schema is written in SQLite's dialect; Postgres gets the same thing with its own column types.
const toPg = (sql) => sql.replace(/INTEGER PRIMARY KEY/g, "BIGSERIAL PRIMARY KEY").replace(/\bINTEGER\b/g, "BIGINT")
  .replace(/\bREAL\b/g, "DOUBLE PRECISION").replace(/\bBLOB\b/g, "BYTEA").replace(" COLLATE NOCASE", "");

export async function setup(db) {
  if (db.dialect === "pg") return setupPg(db);
  await db.executeMultiple(SCHEMA);
  for (const [table, col, type] of ADDED) {
    const cols = await rows(db, `PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === col)) await db.execute(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
}

async function setupPg(db) {
  const tables = [...SCHEMA.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
  const ddl = toPg(SCHEMA).split(";").map((x) => x.trim()).filter(Boolean);
  // Supabase serves everything in "public" through its web API. Row level security with no policies, and no rights for
  // the anon and authenticated roles, keeps the publishable key away from every table. This server's own login is unaffected.
  const lock = `DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ${tables.join(", ")} FROM anon, authenticated; END IF; END $$`;
  await db.batch([
    { sql: "SELECT pg_advisory_xact_lock(7242001)" }, // two servers starting together must not both create tables
    ...ddl,
    ...ADDED.map(([t, c, type]) => `ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} ${toPg(type)}`),
    "CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci ON users (lower(username))",
    ...tables.map((t) => `ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`),
    lock,
  ]);
}

// Board columns of a project. The last one is always "Done".
export const statusesOf = (project) => (project?.statuses ? project.statuses.split("\n") : STATUSES);
const projectById = (db, id) => one(db, "SELECT * FROM projects WHERE id = ?", id);
const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function rows(db, sql, ...args) {
  return (await db.execute({ sql, args })).rows.map((r) => ({ ...r }));
}
export const one = async (db, sql, ...args) => (await rows(db, sql, ...args))[0];

const text = (v, max) => String(v ?? "").trim().slice(0, max);
const pick = (v, list, fallback) => (list.includes(v) ? v : fallback);
const sha = (s) => createHash("sha256").update(s).digest("hex");

export class UserError extends Error {}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(String(password), salt, 32).toString("hex")}`;
}

export async function register(db, { username, password, invite }, { inviteCode, production }) {
  if (inviteCode ? invite !== inviteCode : production) throw new UserError("Wrong invite code.");
  const name = text(username, 30);
  if (!/^[\w.-]{2,30}$/.test(name)) throw new UserError("Username: 2-30 letters, numbers, dots or dashes.");
  if (String(password ?? "").length < 8) throw new UserError("Password needs at least 8 characters.");
  if (await one(db, "SELECT 1 FROM users WHERE lower(username) = lower(?)", name)) throw new UserError("That username is taken.");
  const pass = hashPassword(password);
  const r = await db.execute({ sql: "INSERT INTO users (username, pass) VALUES (?, ?) RETURNING id", args: [name, pass] });
  return Number(r.rows[0].id);
}

export async function login(db, { username, password }, now = Date.now()) {
  const u = await one(db, "SELECT * FROM users WHERE lower(username) = lower(?)", text(username, 30));
  if (u && u.locked_until > now) throw new UserError("Too many tries. Wait 15 minutes.");
  if (u) {
    const [salt, hash] = u.pass.split(":");
    if (timingSafeEqual(scryptSync(String(password ?? ""), salt, 32), Buffer.from(hash, "hex"))) {
      await db.execute({ sql: "UPDATE users SET fails = 0 WHERE id = ?", args: [u.id] });
      return u.id;
    }
    const fails = u.fails + 1;
    await db.execute({
      sql: "UPDATE users SET fails = ?, locked_until = ? WHERE id = ?",
      args: [fails >= 10 ? 0 : fails, fails >= 10 ? now + 15 * 60_000 : 0, u.id],
    });
  }
  throw new UserError("Wrong username or password.");
}

export async function createSession(db, userId) {
  const token = randomBytes(32).toString("hex");
  const expires = Date.now() + 30 * 86_400_000;
  await db.execute({ sql: "INSERT INTO sessions VALUES (?, ?, ?)", args: [sha(token), userId, expires] });
  return { token, expires };
}
export const sessionUser = (db, token) =>
  one(db, "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ?",
    sha(token), Date.now());
export const endSession = (db, token) => db.execute({ sql: "DELETE FROM sessions WHERE hash = ?", args: [sha(token)] });

export async function createProject(db, { key, name }) {
  const k = text(key, 6).toUpperCase();
  const n = text(name, 60);
  if (!/^[A-Z][A-Z0-9]{1,5}$/.test(k)) throw new UserError("Key: 2-6 letters or numbers, starting with a letter.");
  if (!n) throw new UserError("Give the project a name.");
  if (await one(db, "SELECT 1 FROM projects WHERE key = ?", k)) throw new UserError("That key is taken.");
  await db.execute({ sql: "INSERT INTO projects (key, name) VALUES (?, ?)", args: [k, n] });
  return k;
}

const log = (db, issueId, userId, kind, body) =>
  db.execute({
    sql: "INSERT INTO events (issue_id, user_id, kind, body, created) VALUES (?, ?, ?, ?, ?)",
    args: [issueId, userId, kind, body, Date.now()],
  });

// A subtask hangs under a normal issue; everything else may hang under an epic.
const parentFor = (db, projectId, type, parentId, selfId = 0) =>
  type === "Epic" || !parentId ? null : one(db,
    `SELECT id, sprint_id FROM issues WHERE id = ? AND project_id = ? AND id != ? AND
     ${type === "Subtask" ? "type NOT IN ('Epic', 'Subtask')" : "type = 'Epic'"}`, parentId, projectId, selfId);

export async function createIssue(db, userId, projectId, f) {
  const title = text(f.title, 200);
  if (!title) throw new UserError("An issue needs a title.");
  const project = await one(db, "UPDATE projects SET seq = seq + 1 WHERE id = ? RETURNING seq, statuses", projectId);
  if (!project) throw new UserError("Project not found.");
  let type = pick(f.type, TYPES, "Task");
  const parent = await parentFor(db, projectId, type, f.parent_id);
  if (type === "Subtask" && !parent) type = "Task";
  const sprint = f.sprint_id
    ? await one(db, "SELECT id FROM sprints WHERE id = ? AND project_id = ? AND state != 'closed'", f.sprint_id, projectId)
    : null;
  const columns = statusesOf(project);
  const status = pick(f.status, columns, columns[0]);
  const now = Date.now();
  const r = await db.execute({
    sql: `INSERT INTO issues (project_id, num, title, type, priority, status, reporter_id, sprint_id, parent_id,
          done_at, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    args: [projectId, project.seq, title, type, pick(f.priority, PRIORITIES, "Medium"), status, userId,
      sprint?.id ?? (type === "Subtask" ? parent.sprint_id : null), parent?.id ?? null,
      status === "Done" ? now : null, now, now],
  });
  const id = Number(r.rows[0].id);
  await log(db, id, userId, "change", "created the issue");
  const rest = ["description", "assignee_id", "start", "due", "points", "labels"].filter((k) => f[k]);
  if (rest.length) await updateIssue(db, userId, id, Object.fromEntries(rest.map((k) => [k, f[k]])), { quiet: true });
  if (f.assignee_id) await notify(db, id, userId, "gave you a new issue");
  return id;
}

// What the create form demands before anything reaches the board.
export async function submitIssue(db, userId, projectId, f) {
  const missing = [["title", "a title"], ["description", "a description"], ["type", "a type"], ["priority", "a priority"],
    ["assignee_id", "an assignee"], ["due", "a due date"]]
    .filter(([k]) => !(k === "description" ? plainText(cleanHtml(String(f[k] ?? ""))) : text(f[k], 100)))
    .map(([, label]) => label);
  // an epic only shows on the roadmap when it has both dates
  if (f.type === "Epic" && !text(f.start, 10)) missing.push("a start date");
  if (missing.length) throw new UserError(`Add ${missing.join(", ")}.`);
  return createIssue(db, userId, projectId, f);
}

// Validates only the fields present in `f`, so the board can send just a status.
export async function updateIssue(db, userId, issueId, f, { quiet } = {}) {
  const old = await one(db, "SELECT * FROM issues WHERE id = ?", issueId);
  if (!old) throw new UserError("Issue not found.");
  const columns = statusesOf(await projectById(db, old.project_id));
  const ref = async (v, sql, ...args) => (v ? ((await one(db, sql, v, ...args))?.id ?? null) : null);
  let type = "type" in f ? pick(f.type, TYPES, old.type) : old.type;
  const parentId = "parent_id" in f ? f.parent_id : old.parent_id;
  const parent = (await parentFor(db, old.project_id, type, parentId, old.id))?.id ?? null;
  if (type === "Subtask" && !parent) throw new UserError("Pick a parent issue for a subtask.");
  const nextStart = "start" in f ? date(f.start) : old.start;
  const nextDue = "due" in f ? date(f.due) : old.due;
  if (nextStart && nextDue && nextStart > nextDue) throw new UserError("The start date can't be after the due date.");
  const clean = {
    title: (v) => text(v, 200) || old.title,
    description: (v) => {
      if (String(v ?? "").length > 50_000) throw new UserError("That description is too long.");
      const html = cleanHtml(toHtml(String(v ?? "").trim()));
      return html === toHtml(old.description) ? old.description : html;
    },
    type: () => type,
    priority: (v) => pick(v, PRIORITIES, old.priority),
    status: (v) => pick(v, columns, old.status),
    labels: (v) => text(v, 200),
    start: date,
    due: date,
    points: (v) => (v === "" || v == null || !(v >= 0) ? null : Math.min(Math.round(v), 999)),
    assignee_id: (v) => ref(v, "SELECT id FROM users WHERE id = ?"),
    sprint_id: (v) => ref(v, "SELECT id FROM sprints WHERE id = ? AND project_id = ?", old.project_id),
    parent_id: () => parent,
  };
  const input = { ...f };
  if (type !== old.type) input.parent_id = parent;
  const changed = [];
  const set = (col, value) => // col comes from the fixed names in this function, never from input
    db.execute({ sql: `UPDATE issues SET ${col} = ?, updated = ? WHERE id = ?`, args: [value, Date.now(), old.id] });
  for (const [col, fn] of Object.entries(clean)) {
    if (!(col in input)) continue;
    const value = await fn(input[col]);
    if (value === old[col]) continue;
    await set(col, value);
    if (col === "description") await set("plain", plainText(value)); // what search looks through
    if (col === "status" && (value === "Done" || old.status === "Done")) {
      await set("done_at", value === "Done" ? Date.now() : null);
    }
    changed.push(col === "status" ? `moved it to ${value}` : `changed ${col.replace("_id", "")}`);
  }
  // an issue that stops being an epic or a possible parent lets go of its children
  if (type !== old.type) {
    await db.execute({ sql: "UPDATE issues SET parent_id = NULL, type = CASE type WHEN 'Subtask' THEN 'Task' ELSE type END WHERE parent_id = ?", args: [old.id] });
  }
  if (changed.length && !quiet) {
    await log(db, old.id, userId, "change", changed.join(", "));
    await notify(db, old.id, userId, changed.join(", "));
  }
}

export async function addComment(db, userId, issueId, body) {
  const b = text(body, 5000);
  if (!b || !(await one(db, "SELECT 1 FROM issues WHERE id = ?", issueId))) return;
  await log(db, issueId, userId, "comment", b);
  await notify(db, issueId, userId, `commented: ${b.slice(0, 120)}`, b);
}

// Tells the assignee, reporter, earlier commenters and anyone @mentioned. Never the person acting.
async function notify(db, issueId, actorId, what, mentions = "") {
  const issue = await one(db, "SELECT assignee_id, reporter_id FROM issues WHERE id = ?", issueId);
  const to = new Set([issue.assignee_id, issue.reporter_id]);
  for (const r of await rows(db, "SELECT user_id FROM events WHERE issue_id = ? AND kind = 'comment'", issueId)) to.add(r.user_id);
  for (const [, name] of mentions.matchAll(/@([\w.-]+)/g)) {
    to.add((await one(db, "SELECT id FROM users WHERE lower(username) = lower(?)", name.replace(/[.-]+$/, "")))?.id);
  }
  const actor = await one(db, "SELECT username FROM users WHERE id = ?", actorId);
  for (const id of to) {
    if (!id || id === actorId) continue;
    await db.execute({
      sql: "INSERT INTO notes (user_id, issue_id, body, created) VALUES (?, ?, ?, ?)",
      args: [id, issueId, `${actor.username} ${what}`, Date.now()],
    });
  }
}

export async function deleteIssue(db, issueId) {
  const of = (table) => ({ sql: `DELETE FROM ${table} WHERE issue_id = ?`, args: [issueId] });
  await db.batch(
    [
      of("events"), of("files"), of("notes"),
      { sql: "DELETE FROM links WHERE from_id = ? OR to_id = ?", args: [issueId, issueId] },
      { sql: "UPDATE issues SET parent_id = NULL, type = CASE type WHEN 'Subtask' THEN 'Task' ELSE type END WHERE parent_id = ?", args: [issueId] },
      { sql: "DELETE FROM issues WHERE id = ?", args: [issueId] },
    ],
    "write",
  );
}

// `target` is a key such as HOME-3. "is blocked by" is stored as the reverse "blocks".
export async function addLink(db, issueId, kind, target) {
  const [, key, num] = text(target, 20).toUpperCase().match(/^([A-Z][A-Z0-9]+)-(\d+)$/) ?? [];
  const other = key && (await one(db,
    "SELECT i.id FROM issues i JOIN projects p ON p.id = i.project_id WHERE p.key = ? AND i.num = ?", key, Number(num)));
  if (!other || other.id === issueId || !(await one(db, "SELECT 1 FROM issues WHERE id = ?", issueId))) {
    throw new UserError("Enter the key of another issue, like HOME-3.");
  }
  const k = pick(kind, LINK_KINDS, "relates to");
  const [from, to] = k === "is blocked by" ? [other.id, issueId] : [issueId, other.id];
  await db.execute({
    sql: "INSERT INTO links (from_id, to_id, kind) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
    args: [from, to, k === "is blocked by" ? "blocks" : k],
  });
}

export async function addFile(db, userId, issueId, name, data) {
  if (!data.length) throw new UserError("Choose a file first.");
  if (data.length > MAX_FILE) throw new UserError("Files can be up to 2 MB.");
  if (!(await one(db, "SELECT 1 FROM issues WHERE id = ?", issueId))) throw new UserError("Issue not found.");
  const { n } = await one(db, "SELECT COUNT(*) AS n FROM files WHERE issue_id = ?", issueId);
  if (n >= 10) throw new UserError("An issue can hold 10 files.");
  const file = text(name, 120) || "file";
  await db.execute({ sql: "INSERT INTO files (issue_id, name, size, data) VALUES (?, ?, ?, ?)", args: [issueId, file, data.length, data] });
  await log(db, issueId, userId, "change", `attached ${file}`);
}

// Where a card sits in its column: where it was dragged, otherwise by priority then age.
export const CARD_ORDER = `COALESCE(i.rank, (CASE i.priority WHEN 'Highest' THEN 0 WHEN 'High' THEN 1
  WHEN 'Medium' THEN 2 ELSE 3 END) * 1000000.0 + i.num)`;

// beforeId: a card to drop in front of, null for the bottom, undefined to leave the order alone.
export async function placeIssue(db, userId, id, status, beforeId) {
  await updateIssue(db, userId, id, { status });
  if (beforeId === undefined) return;
  const card = await one(db, "SELECT project_id, status FROM issues WHERE id = ?", id);
  await rankBefore(db, id, beforeId, "i.project_id = ? AND i.status = ?", [card.project_id, card.status]);
}

export async function placeInBacklog(db, userId, id, sprintId, beforeId) {
  await updateIssue(db, userId, id, { sprint_id: sprintId ?? "" });
  const card = await one(db, "SELECT project_id, sprint_id FROM issues WHERE id = ?", id);
  await rankBefore(db, id, beforeId, "i.project_id = ? AND i.sprint_id IS NOT DISTINCT FROM ?", [card.project_id, card.sprint_id]);
}

// `where` is one of the two fixed strings above, never input
async function rankBefore(db, id, beforeId, where, args) {
  const peers = await rows(db, `SELECT i.id, ${CARD_ORDER} AS pos FROM issues i WHERE ${where} AND i.id != ? ORDER BY pos`, ...args, id);
  const found = peers.findIndex((p) => p.id === beforeId);
  const next = peers[found]?.pos;
  const prev = found < 0 ? peers.at(-1)?.pos : peers[found - 1]?.pos;
  const rank = next === undefined ? (prev ?? 0) + 1 : ((prev ?? next - 2) + next) / 2;
  await db.execute({ sql: "UPDATE issues SET rank = ? WHERE id = ?", args: [rank, id] });
}

// Points finished in an average sprint, from the last three that ended.
export async function usualPoints(db, projectId) {
  const last = await rows(db, `SELECT COALESCE(SUM(i.points), 0) AS points FROM sprints s
    LEFT JOIN issues i ON i.sprint_id = s.id AND i.status = 'Done' WHERE s.project_id = ? AND s.state = 'closed'
    GROUP BY s.id ORDER BY s.id DESC LIMIT 3`, projectId);
  return last.length ? Math.round(last.reduce((n, s) => n + s.points, 0) / last.length) : 0;
}

export async function createRequest(db, userId, projectId, f) {
  const title = text(f.title, 200);
  if (!title) throw new UserError("Say what you need.");
  if (!(await projectById(db, projectId))) throw new UserError("Project not found.");
  await db.execute({
    sql: "INSERT INTO requests (project_id, user_id, title, body, asked_by, created) VALUES (?, ?, ?, ?, ?, ?)",
    args: [projectId, userId, title, text(f.body, 2000), text(f.asked_by, 80), Date.now()],
  });
}

export async function declineRequest(db, id, reason) {
  const why = text(reason, 200);
  if (!why) throw new UserError("Give a reason, so the person knows why.");
  await db.execute({ sql: "UPDATE requests SET state = 'declined', reason = ? WHERE id = ? AND state = 'waiting'", args: [why, id] });
}

// Called once the accepted request has been filled in and created.
export async function acceptRequest(db, userId, requestId, issueId) {
  const r = await one(db, `SELECT r.* FROM requests r JOIN issues i ON i.project_id = r.project_id
    WHERE r.id = ? AND i.id = ? AND r.state = 'waiting'`, requestId, issueId);
  if (!r) return;
  await db.execute({ sql: "UPDATE requests SET state = 'accepted', issue_id = ? WHERE id = ?", args: [issueId, r.id] });
  if (r.user_id === userId) return;
  await db.execute({
    sql: "INSERT INTO notes (user_id, issue_id, body, created) VALUES (?, ?, ?, ?)",
    args: [r.user_id, issueId, "Your request was accepted", Date.now()],
  });
}

// The same change for several issues of one project. "none" clears the assignee or sprint.
export async function bulkUpdate(db, userId, projectId, ids, changes) {
  const allowed = Object.fromEntries(["status", "priority", "assignee_id", "sprint_id"]
    .filter((k) => changes[k]).map((k) => [k, changes[k] === "none" ? "" : changes[k]]));
  for (const id of ids.slice(0, 200)) {
    if (await one(db, "SELECT 1 FROM issues WHERE id = ? AND project_id = ?", id, projectId)) {
      await updateIssue(db, userId, id, allowed);
    }
  }
}

// A sprint that is not running can go. Its tasks stay in the project and return to the backlog.
export async function deleteSprint(db, sprintId) {
  const sprint = await one(db, "SELECT state FROM sprints WHERE id = ?", sprintId);
  if (!sprint) throw new UserError("That sprint is already gone.");
  if (sprint.state === "active") throw new UserError("Complete the running sprint before deleting it.");
  await db.batch(
    [
      { sql: "UPDATE issues SET sprint_id = NULL WHERE sprint_id = ?", args: [sprintId] },
      { sql: "DELETE FROM sprints WHERE id = ?", args: [sprintId] },
    ],
    "write",
  );
}

export const setGoal = (db, sprintId, goal) =>
  db.execute({ sql: "UPDATE sprints SET goal = ? WHERE id = ?", args: [text(goal, 200), sprintId] });

// Most issues a column should hold, e.g. { "In progress": 3 }. A warning, not a block.
export const limitsOf = (project) => JSON.parse(project?.limits || "{}");

export function daysLeft(sprint, now = Date.now()) {
  return sprint.started != null ? Math.ceil((sprint.started + (sprint.days || 14) * 86_400_000 - now) / 86_400_000) : null;
}

// What the board shows. `totals` ignore the filters, so column limits stay honest.
export function boardView(issues, { q = "", who = 0, type = "", priority = "", hideOld = false, hideDays = 14 }, now = Date.now()) {
  const totals = {};
  for (const i of issues) totals[i.status] = (totals[i.status] ?? 0) + 1;
  const needle = q.toLowerCase();
  const matching = issues.filter((i) =>
    (!needle || `${i.title} ${i.labels}`.toLowerCase().includes(needle)) &&
    (!who || i.assignee_id === who) && (!type || i.type === type) && (!priority || i.priority === priority));
  const old = (i) => i.status === "Done" && now - (i.done_at ?? i.updated) > hideDays * 86_400_000;
  const shown = hideOld ? matching.filter((i) => !old(i)) : matching;
  return { shown, totals, hidden: matching.length - shown.length };
}

// Saves only the settings that were sent, so each card on the settings page can save on its own.
export async function updateProject(db, projectId, f) {
  const project = await projectById(db, projectId);
  if (!project) throw new UserError("Project not found.");
  const whole = (v, lo, hi, fallback) => Math.min(Math.max(Math.round(v) || fallback, lo), hi);
  const set = {};
  if ("name" in f) set.name = text(f.name, 60) || project.name;
  if ("description" in f) set.description = String(f.description ?? "").trim().slice(0, 500);
  if ("sprint_days" in f) set.sprint_days = whole(f.sprint_days, 1, 60, 14);
  if ("hide_days" in f) set.hide_days = whole(f.hide_days, 1, 365, 14);
  let list;
  if ("columns" in f) {
    const seen = new Set(["done"]);
    list = String(f.columns ?? "").split("\n").map((c) => text(c, 30))
      .filter((c) => c && !seen.has(c.toLowerCase()) && seen.add(c.toLowerCase()));
    if (!list.length || list.length > 7) throw new UserError("Use 1 to 7 columns before Done.");
    list.push("Done");
    set.statuses = list.join("\n");
    set.limits = JSON.stringify(Object.fromEntries(
      list.slice(0, -1).map((c) => [c, Math.round(f[`limit:${c}`])]).filter(([, n]) => n > 0 && n < 100)));
  }
  const keys = Object.keys(set);
  if (keys.length) {
    await db.execute({ sql: `UPDATE projects SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, args: [...keys.map((k) => set[k]), projectId] });
  }
  // issues in a removed column move to the first one
  if (list) {
    await db.execute({
      sql: `UPDATE issues SET status = ? WHERE project_id = ? AND status NOT IN (${list.map(() => "?")})`,
      args: [list[0], projectId, ...list],
    });
  }
}

// Removes a project and everything in it. The caller must type the project key.
export async function deleteProject(db, projectId, typedKey) {
  const project = await projectById(db, projectId);
  if (!project) throw new UserError("That project is already gone.");
  if (String(typedKey ?? "").trim().toUpperCase() !== project.key) throw new UserError(`Type ${project.key} to confirm.`);
  const mine = "(SELECT id FROM issues WHERE project_id = ?)";
  await db.batch(
    [
      ...["files", "events", "notes"].map((t) => ({ sql: `DELETE FROM ${t} WHERE issue_id IN ${mine}`, args: [projectId] })),
      { sql: `DELETE FROM links WHERE from_id IN ${mine} OR to_id IN ${mine}`, args: [projectId, projectId] },
      ...["requests", "issues", "sprints"].map((t) => ({ sql: `DELETE FROM ${t} WHERE project_id = ?`, args: [projectId] })),
      { sql: "DELETE FROM projects WHERE id = ?", args: [projectId] },
    ],
    "write",
  );
}

// Every issue of a project as plain rows, for the CSV and JSON downloads.
export async function exportRows(db, project) {
  const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
  const list = await rows(db, `SELECT i.num, i.title, i.type, i.priority, i.status, a.username AS assignee, r.username AS reporter,
    s.name AS sprint, e.title AS epic, i.points, i.start, i.due, i.labels, i.created, i.updated, i.done_at,
    COALESCE(i.plain, i.description) AS description FROM issues i
    LEFT JOIN users a ON a.id = i.assignee_id LEFT JOIN users r ON r.id = i.reporter_id
    LEFT JOIN sprints s ON s.id = i.sprint_id LEFT JOIN issues e ON e.id = i.parent_id
    WHERE i.project_id = ? ORDER BY i.num`, project.id);
  return list.map((i) => ({ id: `${project.key}-${i.num}`, title: i.title, type: i.type, priority: i.priority, status: i.status,
    assignee: i.assignee ?? "", reporter: i.reporter ?? "", sprint: i.sprint ?? "", epic: i.epic ?? "", points: i.points ?? "",
    start: i.start ?? "", due: i.due ?? "", labels: i.labels, created: day(i.created), updated: day(i.updated),
    finished: day(i.done_at), description: i.description ?? "" }));
}

export async function changePassword(db, userId, { current, password }, keepToken) {
  const u = await one(db, "SELECT username FROM users WHERE id = ?", userId);
  await login(db, { username: u.username, password: current });
  if (String(password ?? "").length < 8) throw new UserError("Password needs at least 8 characters.");
  await db.batch(
    [
      { sql: "UPDATE users SET pass = ? WHERE id = ?", args: [hashPassword(password), userId] },
      { sql: "DELETE FROM sessions WHERE user_id = ? AND hash != ?", args: [userId, sha(keepToken)] },
    ],
    "write",
  );
}

// Work left at the end of each day of a sprint, in points (or issues when nothing has points).
export function burndown(sprint, issues, now = Date.now()) {
  const DAY = 86_400_000;
  const unit = issues.some((i) => i.points) ? "points" : "issues";
  const size = (i) => (unit === "points" ? (i.points ?? 0) : 1);
  const total = issues.reduce((n, i) => n + size(i), 0);
  const days = sprint.days || 14;
  return Array.from({ length: days + 1 }, (_, day) => {
    const end = sprint.started + day * DAY;
    const done = issues.filter((i) => i.status === "Done" && (i.done_at ?? i.updated) <= end);
    const left = day === 0 ? total : total - done.reduce((n, i) => n + size(i), 0);
    return { day, unit, ideal: total - (total * day) / days, left: day === 0 || end - DAY < now ? left : null };
  });
}

export async function createSprint(db, projectId) {
  const { n } = await one(db, "SELECT COUNT(*) AS n FROM sprints WHERE project_id = ?", projectId);
  await db.execute({ sql: "INSERT INTO sprints (project_id, name) VALUES (?, ?)", args: [projectId, `Sprint ${n + 1}`] });
}

export async function startSprint(db, sprintId, days, goal) {
  const length = Math.min(Math.max(Math.round(days) || 14, 1), 60);
  const r = await db.execute({
    sql: `UPDATE sprints SET state = 'active', started = ?, days = ?, goal = COALESCE(NULLIF(?, ''), goal) WHERE id = ? AND state = 'planned' AND NOT EXISTS
          (SELECT 1 FROM sprints a WHERE a.project_id = sprints.project_id AND a.state = 'active')`,
    args: [Date.now(), length, text(goal, 200), sprintId],
  });
  if (!r.rowsAffected) throw new UserError("Finish the running sprint first.");
}

// Unfinished work goes back to the backlog.
export async function completeSprint(db, sprintId) {
  await db.batch(
    [
      {
        sql: `UPDATE issues SET sprint_id = NULL WHERE sprint_id = ? AND status != 'Done'
              AND EXISTS (SELECT 1 FROM sprints WHERE id = ? AND state = 'active')`,
        args: [sprintId, sprintId],
      },
      { sql: "UPDATE sprints SET state = 'closed', ended = ? WHERE id = ? AND state = 'active'", args: [Date.now(), sprintId] },
    ],
    "write",
  );
}
