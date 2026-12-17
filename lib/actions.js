"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "./db.js";
import { requireUser, signIn } from "./auth.js";
import * as core from "./core.js";
import * as finance from "./finance.js";

// Runs fn; a UserError is shown on the page the form came from.
async function attempt(back, fn) {
  let message;
  try {
    await fn();
  } catch (e) {
    if (!(e instanceof core.UserError)) throw e;
    message = e.message;
  }
  if (message) redirect(`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`);
  revalidatePath("/", "layout");
}
const local = (path) => (/^\/(?!\/)[\w\-/?=&%.]*$/.test(path) ? path : "/");
const form = (fd) => Object.fromEntries(fd);

export async function authenticate(fd) {
  const f = form(fd);
  const back = f.mode === "register" ? "/login?new=1" : "/login";
  await attempt(back, async () => {
    const db = await getDb();
    const id = f.mode === "register"
      ? await core.register(db, f, { inviteCode: process.env.INVITE_CODE, production: process.env.NODE_ENV === "production" })
      : await core.login(db, f);
    await signIn(id);
  });
  redirect("/");
}

export async function logout() {
  const jar = await cookies();
  const token = jar.get("session")?.value;
  if (token) await core.endSession(await getDb(), token);
  jar.delete("session");
  redirect("/login");
}

export async function addProject(fd) {
  const { db } = await requireUser();
  let key;
  await attempt("/", async () => (key = await core.createProject(db, form(fd))));
  redirect(`/p/${key}`);
}

export async function addIssue(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  let id;
  await attempt(local(f.form), async () => {
    id = await core.submitIssue(db, user.id, Number(f.project_id), f);
    if (f.request_id) await core.acceptRequest(db, user.id, Number(f.request_id), id);
  });
  const back = local(f.back);
  redirect(`${back}${back.includes("?") ? "&" : "?"}created=${id}`);
}

export async function saveIssue(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  const page = `/issue/${Number(f.id)}${f.from ? `?from=${encodeURIComponent(f.from)}` : ""}`;
  await attempt(local(page), () => core.updateIssue(db, user.id, Number(f.id), f));
  // only the issue page sends `from`; the backlog's Move button stays where it is
  if (f.from) redirect(`${local(page)}&saved=${Date.now()}`);
}

export async function moveIssue(id, status, beforeId) {
  const { db, user } = await requireUser();
  const before = typeof beforeId === "number" || beforeId === null ? beforeId : undefined;
  await attempt("/", () => core.placeIssue(db, user.id, Number(id), status, before));
}

export async function bulkChange(projectId, ids, changes) {
  const { db, user } = await requireUser();
  await attempt("/", () => core.bulkUpdate(db, user.id, Number(projectId), [].concat(ids).map(Number), changes ?? {}));
}

export async function comment(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  await attempt("/", () => core.addComment(db, user.id, Number(f.id), f.body));
}

export async function removeIssue(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt("/", () => core.deleteIssue(db, Number(f.id)));
  redirect(local(f.back));
}

export async function sprintAction(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt(local(f.back), () => {
    if (f.op === "start") return core.startSprint(db, Number(f.id), Number(f.days), f.goal);
    if (f.op === "delete") return core.deleteSprint(db, Number(f.id));
    if (f.op === "goal") return core.setGoal(db, Number(f.id), f.goal);
    if (f.op === "complete") return core.completeSprint(db, Number(f.id));
    return core.createSprint(db, Number(f.project_id));
  });
}

export async function linkAction(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt(`/issue/${Number(f.id)}`, () =>
    f.link_id
      ? db.execute({ sql: "DELETE FROM links WHERE id = ?", args: [Number(f.link_id)] })
      : core.addLink(db, Number(f.id), f.kind, f.target));
}

export async function fileAction(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  await attempt(`/issue/${Number(f.id)}`, async () => {
    if (f.file_id) return db.execute({ sql: "DELETE FROM files WHERE id = ?", args: [Number(f.file_id)] });
    const data = Buffer.from(await f.file.arrayBuffer());
    return core.addFile(db, user.id, Number(f.id), f.file.name, data);
  });
}

export async function saveProject(fd) {
  const { db } = await requireUser();
  const { section, ...f } = form(fd);
  const back = local(f.back);
  await attempt(back, () => core.updateProject(db, Number(f.id), f));
  redirect(`${back}?saved=${encodeURIComponent(section ?? "")}`);
}

export async function removeProject(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt(local(f.back), () => core.deleteProject(db, Number(f.id), f.confirm));
  redirect("/");
}

export async function markRead() {
  const { db, user } = await requireUser();
  await db.execute({ sql: "UPDATE notes SET seen = 1 WHERE user_id = ?", args: [user.id] });
  revalidatePath("/", "layout");
}

export async function savePassword(fd) {
  const { db, user } = await requireUser();
  const token = (await cookies()).get("session").value;
  await attempt("/account", () => core.changePassword(db, user.id, form(fd), token));
  redirect("/account?saved=1");
}

export async function rankInBacklog(id, sprintId, beforeId) {
  const { db, user } = await requireUser();
  await attempt("/", () => core.placeInBacklog(db, user.id, Number(id), Number(sprintId) || null, Number(beforeId) || null));
}

export async function quickEdit(id, field, value) {
  const { db, user } = await requireUser();
  if (!["priority", "points", "assignee_id"].includes(field)) return;
  await attempt("/", () => core.updateIssue(db, user.id, Number(id), { [field]: value }));
}

export async function addRequest(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  const back = local(f.back);
  await attempt(back, () => core.createRequest(db, user.id, Number(f.project_id), f));
  redirect(`${back}?sent=1`);
}

export async function declineRequest(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt(local(f.back), () => core.declineRequest(db, Number(f.id), f.reason));
}

export async function addToSprint(id, sprintId) {
  const { db, user } = await requireUser();
  await attempt("/", () => core.updateIssue(db, user.id, Number(id), { sprint_id: Number(sprintId) }));
}

// Editing a bar on the roadmap, by drag or from its panel. Returns the problem instead of redirecting,
// so the page stays where it is. `start` may be "" to clear it from a task.
export async function patchIssue(id, fields) {
  const { db, user } = await requireUser();
  const allowed = ["title", "start", "due", "status", "assignee_id"];
  const clean = Object.fromEntries(allowed.filter((k) => k in fields).map((k) => [k, fields[k]]));
  try {
    await core.updateIssue(db, user.id, Number(id), clean);
  } catch (e) {
    if (e instanceof core.UserError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}

// ---- finance ----
const upload = async (f) => (f && f.size ? { name: f.name, data: Buffer.from(await f.arrayBuffer()) } : null);

export async function addExpense(fd) {
  const { db, user } = await requireUser();
  const f = form(fd);
  const shares = Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith("share:")).map(([k, v]) => [k.slice(6), v]));
  await attempt("/finance", async () => finance.addExpense(db, user.id, { ...f, who: fd.getAll("who"), shares }, await upload(f.file)));
  redirect("/finance?saved=1");
}

export async function expenseAction(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  const id = Number(f.id);
  await attempt("/finance", async () => {
    if (f.op === "stop") return finance.stopExpense(db, id);
    if (f.op === "keep") return finance.keepExpense(db, id);
    if (f.op === "delete") return finance.removeExpense(db, id);
    if (f.op === "receipt") {
      const file = await upload(f.file);
      if (!file) throw new core.UserError("Choose a file first.");
      return finance.addReceipt(db, id, file);
    }
  });
}

export async function settleAction(fd) {
  const { db } = await requireUser();
  const f = form(fd);
  await attempt("/finance", () => (f.undo ? finance.removeSettlement(db, Number(f.undo)) : finance.settle(db, f)));
}
