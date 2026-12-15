import Link from "next/link";
import { requireUser } from "../../../lib/auth.js";
import { one, rows, statusesOf, limitsOf, boardView, daysLeft, usualPoints, CARD_ORDER, TYPES, PRIORITIES } from "../../../lib/core.js";
import { sprintAction } from "../../../lib/actions.js";
import { Header, CreateLink, Created, Options, getProject } from "../../../lib/ui.js";
import Board from "./board.js";
import AddFromBacklog from "./add-from-backlog.js";

export default async function BoardPage({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const query = await searchParams;
  const { q = "", who = "", type = "", priority = "", mine, all, error, created, group = "" } = query;
  const base = `/p/${project.key}`;
  const sprint = await one(db, "SELECT * FROM sprints WHERE project_id = ? AND state = 'active'", project.id);
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  const issues = await rows(db, `SELECT i.id, i.num, i.title, i.type, i.priority, i.status, i.points, i.labels, i.due,
    i.done_at, i.updated, i.assignee_id, u.username,
    CASE WHEN up.type = 'Epic' THEN up.title WHEN top.type = 'Epic' THEN top.title END AS epic,
    (SELECT COUNT(*) FROM issues c WHERE c.parent_id = i.id AND c.type = 'Subtask') AS subs,
    (SELECT COUNT(*) FROM issues c WHERE c.parent_id = i.id AND c.type = 'Subtask' AND c.status = 'Done') AS subs_done,
    (SELECT COUNT(*) FROM events e WHERE e.issue_id = i.id AND e.kind = 'comment') AS comments,
    (SELECT COUNT(*) FROM files f WHERE f.issue_id = i.id) AS files
    FROM issues i LEFT JOIN users u ON u.id = i.assignee_id
    LEFT JOIN issues up ON up.id = i.parent_id LEFT JOIN issues top ON top.id = up.parent_id
    WHERE i.project_id = ? ${sprint ? "AND i.sprint_id = ?" : ""}
    ORDER BY ${CARD_ORDER}`, project.id, ...(sprint ? [sprint.id] : []));
  const sprints = await rows(db, "SELECT id, name FROM sprints WHERE project_id = ? AND state != 'closed' ORDER BY state, id", project.id);
  const grouping = ["assignee", "epic", "priority"].includes(group) ? group : "";
  const waiting = sprint ? await rows(db, `SELECT i.id, i.num, i.title, i.priority, i.points,
    LENGTH(COALESCE(i.plain, i.description)) AS words FROM issues i WHERE i.project_id = ? AND i.sprint_id IS NULL
    AND i.status != 'Done' AND i.type != 'Epic' ORDER BY ${CARD_ORDER}`, project.id) : [];
  const view = boardView(issues, {
    q: String(q), type, priority, who: mine ? user.id : Number(who) || 0,
    hideOld: !sprint && !all && !q, hideDays: project.hide_days ?? 14, // a running sprint shows all of its own Done work
  });
  const link = (changes) => {
    const next = new URLSearchParams(Object.entries({ q, who, type, priority, mine, all, group, ...changes }).filter(([, v]) => v));
    return next.size ? `${base}?${next}` : base;
  };
  const left = sprint && daysLeft(sprint);
  const finished = sprint ? issues.filter((i) => i.status === "Done").length : 0;
  return (
    <>
      <Header user={user} project={project} tab="board" />
      <main className="wide">
        {error && <p className="error" role="alert">{error}</p>}
        <div className="project-head">
          <b className="key">{project.key}</b>
          <div>
            <h2>{project.name} board</h2>
            <small>{sprint ? `Showing ${sprint.name}, the running sprint` : "Showing the issues in this project"}</small>
          </div>
          <span className="push"><CreateLink project={project} /></span>
        </div>

        {sprint && (
          <div className="panel sprint-bar">
            <strong>{sprint.name}</strong>
            {sprint.goal && <span className="goal">Goal: {sprint.goal}</span>}
            {left != null && (
              <span className={left < 0 ? "late" : undefined}>
                {left < 0 ? `${-left} days over` : left === 0 ? "Ends today" : `${left} days left`}
              </span>
            )}
            <span>{finished} of {issues.length} done</span>
            <meter max={issues.length || 1} value={finished} aria-label="Sprint progress" />
            <details className="goal-edit">
              <summary>{sprint.goal ? "Edit goal" : "Add goal"}</summary>
              <form action={sprintAction}>
                <input type="hidden" name="back" value={base} />
                <input type="hidden" name="id" value={sprint.id} />
                <input type="hidden" name="op" value="goal" />
                <input name="goal" defaultValue={sprint.goal ?? ""} maxLength={200} aria-label="Sprint goal" />
                <button>Save goal</button>
              </form>
            </details>
            <details>
              <summary>Complete sprint</summary>
              <form action={sprintAction}>
                <input type="hidden" name="back" value={base} />
                <input type="hidden" name="id" value={sprint.id} />
                <input type="hidden" name="op" value="complete" />
                <span>{issues.length - finished} unfinished will go back to the backlog.</span>
                <button>Yes, complete it</button>
              </form>
            </details>
          </div>
        )}

        {sprint && (
          <AddFromBacklog items={waiting} sprintId={sprint.id} projectKey={project.key}
            points={issues.reduce((n, i) => n + (i.points ?? 0), 0)} usual={await usualPoints(db, project.id)} />
        )}

        <form className="row">
          <Link href={link({ mine: mine ? "" : "1", who: "" })} className="chip" aria-pressed={Boolean(mine)}>Only my issues</Link>
          {mine && <input type="hidden" name="mine" value="1" />}
          <input name="q" defaultValue={q} placeholder="Search title or label" />
          {!mine && (
            <select name="who" defaultValue={who} aria-label="Assignee">
              <option value="">Anyone</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
            </select>
          )}
          <select name="priority" defaultValue={priority} aria-label="Priority">
            <option value="">All priorities</option><Options list={PRIORITIES} />
          </select>
          <select name="type" defaultValue={type} aria-label="Type">
            <option value="">All types</option><Options list={TYPES} />
          </select>
          <select name="group" defaultValue={grouping} aria-label="Group rows by">
            <option value="">No rows</option>
            <option value="assignee">Rows by person</option>
            <option value="epic">Rows by epic</option>
            <option value="priority">Rows by priority</option>
          </select>
          <button className="ghost">Apply</button>
          {(q || who || type || priority || mine) && <Link href={base}>Clear</Link>}
        </form>
        <p className="legend">
          Priority: {PRIORITIES.map((v) => <b key={v} className={`prio p-${v}`}>{v}</b>)}
          {view.hidden > 0 && <Link href={link({ all: "1" })}>Show {view.hidden} older Done</Link>}
          {all && <Link href={link({ all: "" })}>Hide older Done</Link>}
        </p>
        <Board issues={view.shown} totals={view.totals} limits={limitsOf(project)} statuses={statusesOf(project)}
          projectKey={project.key} projectId={project.id} group={grouping} users={users} sprints={sprints} today={new Date().toISOString().slice(0, 10)} />
        <Created id={created} project={project} from="board" stay={base} />
      </main>
    </>
  );
}
