import Link from "next/link";
import { requireUser } from "../../../../lib/auth.js";
import { one, rows, statusesOf, PRIORITIES } from "../../../../lib/core.js";
import { addIssue } from "../../../../lib/actions.js";
import { toHtml } from "../../../../lib/html.js";
import Editor from "../../../../lib/editor.js";
import { Header, Options, getProject } from "../../../../lib/ui.js";

export default async function NewIssuePage({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const q = await searchParams;
  const parent = q.parent && (await one(db, "SELECT id, num, title, type, sprint_id FROM issues WHERE id = ? AND project_id = ?",
    Number(q.parent) || 0, project.id));
  const from = ["backlog", "roadmap"].includes(q.from) ? q.from : "board";
  const base = `/p/${project.key}`;
  const back = parent ? `/issue/${parent.id}?from=${from}` : from === "board" ? base : `${base}/${from}`;
  const types = parent ? (parent.type === "Epic" ? ["Story", "Task", "Bug"] : ["Subtask"])
    : q.type === "Epic" ? ["Epic"] : ["Task", "Story", "Bug", "Epic"];
  // accepting a request starts the form with what the person wrote
  const request = q.request && (await one(db, "SELECT * FROM requests WHERE id = ? AND project_id = ? AND state = 'waiting'",
    Number(q.request) || 0, project.id));
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  const sprints = await rows(db, "SELECT * FROM sprints WHERE project_id = ? AND state != 'closed' ORDER BY state, id", project.id);
  // added from the board, it goes into the running sprint so it shows up there
  const sprint = parent ? parent.sprint_id : from === "board" ? sprints.find((s) => s.state === "active")?.id : null;
  const here = `${base}/new?from=${from}${request ? `&request=${request.id}` : ""}${parent ? `&parent=${parent.id}` : ""}${q.type === "Epic" ? "&type=Epic" : ""}`;
  return (
    <>
      <Header user={user} project={project} tab={from} title="New issue" />
      <main>
        <Link href={back} className="back">← Cancel</Link>
        {q.error && <p className="error" role="alert">{q.error}</p>}
        {parent && <p>Under {project.key}-{parent.num} {parent.title}</p>}
        <form action={addIssue} className="stack panel">
          <input type="hidden" name="project_id" value={project.id} />
          <input type="hidden" name="form" value={here} />
          <input type="hidden" name="back" value={request ? `${base}/backlog` : back} />
          {request && <input type="hidden" name="request_id" value={request.id} />}
          {parent && <input type="hidden" name="parent_id" value={parent.id} />}
          <label>Title *<input name="title" required maxLength={200} defaultValue={request?.title} autoFocus placeholder="An action and a result" /></label>
          <div className="field">
            <span>Description *</span>
            <Editor name="description" initial={request ? toHtml(request.body) : ""} required />
          </div>
          <div className="grid">
            <label>Type *
              <select name="type" required defaultValue={types.length === 1 ? types[0] : ""}>
                {types.length > 1 && <option value="" disabled>Choose…</option>}<Options list={types} />
              </select>
            </label>
            <label>Priority *
              <select name="priority" required defaultValue="">
                <option value="" disabled>Choose…</option><Options list={PRIORITIES} />
              </select>
            </label>
            <label>Assignee *
              <select name="assignee_id" required defaultValue="">
                <option value="" disabled>Choose…</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.username}{u.id === user.id && " (you)"}</option>)}
              </select>
            </label>
            <label>Due date *<input name="due" type="date" required /></label>
            <label>Status<select name="status"><Options list={statusesOf(project)} /></select></label>
            <label>Sprint
              <select name="sprint_id" defaultValue={sprint ?? ""}>
                <option value="">Backlog</option>
                {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label>Start date{q.type === "Epic" && " *"}
              <input name="start" type="date" required={q.type === "Epic"} defaultValue={q.type === "Epic" ? new Date().toISOString().slice(0, 10) : undefined} />
            </label>
            <label>Points<input name="points" type="number" min="0" max="999" /></label>
            <label>Labels<input name="labels" maxLength={200} /></label>
          </div>
          <small>* needed before the issue is created</small>
          <button>Create issue</button>
        </form>
      </main>
    </>
  );
}
