import Link from "next/link";
import { requireUser } from "../../../../lib/auth.js";
import { rows, statusesOf } from "../../../../lib/core.js";
import { saveIssue } from "../../../../lib/actions.js";
import Timeline from "./timeline.js";
import { Header, CreateLink, Created, getProject } from "../../../../lib/ui.js";

const DAY = 86_400_000;

export default async function Roadmap({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const { created } = await searchParams;
  const base = `/p/${project.key}`;
  const epics = await rows(db, `SELECT e.id, e.num, e.title, e.start, e.due, e.status, e.assignee_id, COUNT(c.id) AS total,
    COALESCE(SUM(CASE WHEN c.status = 'Done' THEN 1 ELSE 0 END), 0) AS done FROM issues e LEFT JOIN issues c ON c.parent_id = e.id
    WHERE e.project_id = ? AND e.type = 'Epic' GROUP BY e.id ORDER BY e.start IS NULL, e.start, e.num`, project.id);
  const sprints = await rows(db, "SELECT name, state, started, ended, days FROM sprints WHERE project_id = ? AND started IS NOT NULL ORDER BY id", project.id);
  const tasks = await rows(db, `SELECT i.id, i.title, i.status, i.start, i.due, i.parent_id, i.assignee_id, u.username FROM issues i
    LEFT JOIN users u ON u.id = i.assignee_id WHERE i.project_id = ? AND i.type != 'Epic'
    AND i.parent_id IN (SELECT id FROM issues WHERE type = 'Epic') AND i.due IS NOT NULL ORDER BY i.due, i.num`, project.id);
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  const dated = epics.filter((e) => e.start && e.due && e.start <= e.due);
  const undated = epics.filter((e) => !dated.includes(e));

  const now = Date.now();
  const bands = sprints.map((s) => ({ ...s, from: s.started, to: s.ended ?? s.started + (s.days || 14) * DAY }));
  const today = new Date(now).toISOString().slice(0, 10);

  return (
    <>
      <Header user={user} project={project} tab="roadmap" />
      <main className="wide">
        <div className="row between">
          <p className="intro">Each long bar is a big goal (an epic). The smaller bars under it are its tasks.</p>
          <CreateLink project={project} from="roadmap" type="Epic" label="+ Create epic" />
        </div>
        {dated.length > 0 || bands.length > 0 ? (
          <Timeline epics={dated.map((e) => ({ ...e, tasks: tasks.filter((t) => t.parent_id === e.id) }))}
            bands={bands} statuses={statusesOf(project)} users={users} base={base} now={now} />
        ) : null}

        {undated.length > 0 && (
          <section className="panel">
            <h3>Pick dates to put these on the timeline</h3>
            <ul className="list">
              {undated.map((e) => (
                <li key={e.id}>
                  <span className="what"><Link href={`/issue/${e.id}?from=roadmap`}><strong>{e.title}</strong></Link>
                    <small>{e.done}/{e.total} tasks done</small></span>
                  <form action={saveIssue} className="row">
                    <input type="hidden" name="id" value={e.id} />
                    <label className="check">Start <input name="start" type="date" required defaultValue={e.start ?? today} /></label>
                    <label className="check">Due <input name="due" type="date" required defaultValue={e.due ?? ""} /></label>
                    <button>Add to timeline</button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        )}
        {epics.length === 0 && (
          <section className="panel">
            <h3>How to build your roadmap</h3>
            <ol>
              <li>Press <strong>+ Create epic</strong> and give it a start and due date.</li>
              <li>Open the epic and press <strong>+ Add issue to epic</strong> for each smaller task.</li>
              <li>Move those tasks to Done and the bar fills up.</li>
            </ol>
          </section>
        )}
        <Created id={created} project={project} from="roadmap" stay={`${base}/roadmap`} />
      </main>
    </>
  );
}
