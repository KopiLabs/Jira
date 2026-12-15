import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "../../../lib/auth.js";
import { one, rows, statusesOf, TYPES, PRIORITIES, LINK_KINDS } from "../../../lib/core.js";
import { saveIssue, comment, removeIssue, linkAction, fileAction } from "../../../lib/actions.js";
import Editor from "../../../lib/editor.js";
import { toHtml } from "../../../lib/html.js";
import { Header, CreateLink, Created, Options } from "../../../lib/ui.js";

export default async function Issue({ params, searchParams }) {
  const { user, db } = await requireUser();
  const { error, saved, created, from: came } = await searchParams;
  const issue = await one(db, "SELECT * FROM issues WHERE id = ?", Number((await params).id) || 0);
  if (!issue) notFound();
  const project = await one(db, "SELECT * FROM projects WHERE id = ?", issue.project_id);
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  const sprints = await rows(db, "SELECT * FROM sprints WHERE project_id = ? AND (state != 'closed' OR id = ?)",
    project.id, issue.sprint_id);
  const parents = await rows(db, `SELECT id, num, title, type FROM issues WHERE project_id = ? AND id != ?
    AND type != 'Subtask' ORDER BY num`, project.id, issue.id);
  const wanted = (p) => (issue.type === "Subtask" ? p.type !== "Epic" : p.type === "Epic");
  const links = await rows(db, `SELECT l.id, l.kind, l.from_id = ?1 AS outward, i.id AS other, i.title, i.num, i.status, p.key
    FROM links l JOIN issues i ON i.id = CASE WHEN l.from_id = ?1 THEN l.to_id ELSE l.from_id END
    JOIN projects p ON p.id = i.project_id WHERE l.from_id = ?1 OR l.to_id = ?1`, issue.id);
  const files = await rows(db, "SELECT id, name, size FROM files WHERE issue_id = ?", issue.id);
  const children = await rows(db, "SELECT id, num, title, status FROM issues WHERE parent_id = ?", issue.id);
  const events = await rows(db, `SELECT e.*, u.username FROM events e JOIN users u ON u.id = e.user_id
    WHERE e.issue_id = ? ORDER BY e.id`, issue.id);
  // where "back" goes, depending on the page the issue was opened from
  const base = `/p/${project.key}`;
  const places = {
    board: [base, "board"], backlog: [`${base}/backlog`, "backlog"], roadmap: [`${base}/roadmap`, "roadmap"],
    home: ["/", "home"], inbox: ["/inbox", "inbox"],
  };
  const from = Object.hasOwn(places, came) ? came : "board";
  const [backHref, backName] = places[from];
  const select = (label, name, value, options) => (
    <label>{label}<select name={name} defaultValue={value ?? ""}>{options}</select></label>
  );
  return (
    <>
      <Header user={user} project={project} tab={from === "home" || from === "inbox" ? undefined : from} title={`${project.key}-${issue.num}`} />
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        <Link href={backHref} className="back">← Back to {backName}</Link>
        {/* keyed on updated so fields refresh after a save */}
        <form action={saveIssue} className="stack panel" key={issue.updated}>
          <input type="hidden" name="id" value={issue.id} />
          <input type="hidden" name="from" value={from} />
          <label>Title<input name="title" defaultValue={issue.title} required maxLength={200} /></label>
          <div className="field">
            <span>Description</span>
            <Editor name="description" initial={toHtml(issue.description)} />
          </div>
          <div className="grid">
            {select("Status", "status", issue.status, <Options list={statusesOf(project)} />)}
            {select("Type", "type", issue.type, <Options list={issue.type === "Epic" || issue.type === "Subtask" || children.length === 0 ? TYPES : TYPES.filter((t) => t !== "Subtask")} />)}
            {select("Priority", "priority", issue.priority, <Options list={PRIORITIES} />)}
            {select("Assignee", "assignee_id", issue.assignee_id, <>
              <option value="">Unassigned</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
            </>)}
            {select("Sprint", "sprint_id", issue.sprint_id, <>
              <option value="">Backlog</option>
              {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </>)}
            {select(issue.type === "Subtask" ? "Parent issue" : "Epic (or parent for a subtask)", "parent_id", issue.parent_id, <>
              <option value="">None</option>
              {parents.filter((p) => issue.type !== "Epic" && (wanted(p) || issue.type !== "Subtask"))
                .map((p) => <option key={p.id} value={p.id}>{p.type}: {p.title}</option>)}
            </>)}
            <label>Start<input name="start" type="date" defaultValue={issue.start ?? ""} /></label>
            <label>Points<input name="points" type="number" min="0" max="999" defaultValue={issue.points ?? ""} /></label>
            <label>Due<input name="due" type="date" defaultValue={issue.due ?? ""} /></label>
            <label>Labels<input name="labels" defaultValue={issue.labels} maxLength={200} /></label>
          </div>
          <button>Save</button>
        </form>
        {issue.type !== "Subtask" && (
          <>
            <h3>{issue.type === "Epic" ? "In this epic" : "Subtasks"}</h3>
            <ul className="list">
              {children.map((c) => (
                <li key={c.id}><Link href={`/issue/${c.id}?from=${from}`}>{project.key}-{c.num} {c.title}</Link><small>{c.status}</small></li>
              ))}
            </ul>
            <p><CreateLink project={project} from={from} parent={issue.id}
              label={issue.type === "Epic" ? "+ Add issue to epic" : "+ Add subtask"} /></p>
          </>
        )}
        <h3>Linked issues</h3>
        <ul className="list">
          {links.map((l) => (
            <li key={l.id}>
              <span>{l.kind === "blocks" && !l.outward ? "is blocked by" : l.kind === "duplicates" && !l.outward ? "is duplicated by" : l.kind}{" "}
                <Link href={`/issue/${l.other}?from=${from}`}>{l.key}-{l.num} {l.title}</Link> <small>{l.status}</small></span>
              <form action={linkAction}>
                <input type="hidden" name="id" value={issue.id} />
                <input type="hidden" name="link_id" value={l.id} />
                <button className="ghost">Remove</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={linkAction} className="row">
          <input type="hidden" name="id" value={issue.id} />
          <select name="kind" aria-label="Link type"><Options list={LINK_KINDS} /></select>
          <input name="target" placeholder={`${project.key}-1`} required maxLength={20} aria-label="Issue key" />
          <button className="ghost">Link</button>
        </form>
        <h3>Attachments</h3>
        <ul className="list">
          {files.map((f) => (
            <li key={f.id}>
              <a href={`/file/${f.id}`}>{f.name}</a>
              <form action={fileAction} className="row">
                <small>{Math.ceil(f.size / 1024)} KB</small>
                <input type="hidden" name="id" value={issue.id} />
                <input type="hidden" name="file_id" value={f.id} />
                <button className="ghost">Remove</button>
              </form>
            </li>
          ))}
        </ul>
        <form action={fileAction} className="row">
          <input type="hidden" name="id" value={issue.id} />
          <input type="file" name="file" required aria-label="File, up to 2 MB" />
          <button className="ghost">Attach (2 MB max)</button>
        </form>
        <h3>Activity</h3>
        <ul className="list">
          {events.map((e) => (
            <li key={e.id}>
              <span><strong>{e.username}</strong> {e.kind === "change" ? e.body : <span className="body">{e.body}</span>}</span>
              <small>{new Date(e.created).toISOString().slice(0, 16).replace("T", " ")} UTC</small>
            </li>
          ))}
        </ul>
        <form action={comment} className="stack">
          <input type="hidden" name="id" value={issue.id} />
          <textarea name="body" rows={3} required maxLength={5000} placeholder="Add a comment. @name notifies someone." />
          <button>Comment</button>
        </form>
        <details>
          <summary>Delete issue</summary>
          <form action={removeIssue}>
            <input type="hidden" name="id" value={issue.id} />
            <input type="hidden" name="back" value={backHref} />
            <button className="danger">Delete {project.key}-{issue.num} for good</button>
          </form>
        </details>
        <Created id={created} project={project} from={from} stay={`/issue/${issue.id}?from=${from}`} />
        {saved && !error && (
          <div className="toast" role="status" key={saved}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M7 12.5l3.5 3.5L17 9" /></svg>
            <strong>Saved</strong>
            <Link href={backHref} className="button">Back to {backName}</Link>
            <Link href={`/issue/${issue.id}?from=${from}`} replace scroll={false}>Keep editing</Link>
          </div>
        )}
      </main>
    </>
  );
}
