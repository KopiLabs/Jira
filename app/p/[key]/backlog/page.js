import { requireUser } from "../../../../lib/auth.js";
import { rows, usualPoints, CARD_ORDER } from "../../../../lib/core.js";
import { sprintAction } from "../../../../lib/actions.js";
import { Header, CreateLink, Created, getProject } from "../../../../lib/ui.js";
import BacklogList from "./list.js";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default async function Backlog({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const { error, created } = await searchParams;
  const back = `/p/${project.key}/backlog`;
  const sprints = await rows(db, "SELECT * FROM sprints WHERE project_id = ? AND state != 'closed' ORDER BY state, id", project.id);
  const past = await rows(db, `SELECT s.id, s.name, s.started, s.ended, COUNT(i.id) AS tasks,
    COALESCE(SUM(CASE WHEN i.status = 'Done' THEN 1 ELSE 0 END), 0) AS done, COALESCE(SUM(CASE WHEN i.status = 'Done' THEN i.points END), 0) AS points
    FROM sprints s LEFT JOIN issues i ON i.sprint_id = s.id WHERE s.project_id = ? AND s.state = 'closed'
    GROUP BY s.id ORDER BY s.id DESC`, project.id);
  const issues = await rows(db, `SELECT i.id, i.num, i.title, i.type, i.status, i.priority, i.points, i.labels, i.assignee_id,
    i.sprint_id, LENGTH(COALESCE(i.plain, i.description)) AS words
    FROM issues i WHERE i.project_id = ? ORDER BY ${CARD_ORDER}`, project.id);
  const users = await rows(db, "SELECT id, username FROM users ORDER BY username");
  return (
    <>
      <Header user={user} project={project} tab="backlog" />
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        <form action={sprintAction} className="row">
          <CreateLink project={project} from="backlog" />
          <input type="hidden" name="back" value={back} />
          <input type="hidden" name="project_id" value={project.id} />
          <button className="ghost">New sprint</button>
        </form>
        <BacklogList issues={issues} sprints={sprints} users={users} projectKey={project.key} sprintDays={project.sprint_days ?? 14}
          usual={await usualPoints(db, project.id)} />
        {past.length > 0 && (
          <section className="panel">
            <h3>Past sprints <small>{past.length}</small></h3>
            <ul className="list">
              {past.map((s) => (
                <li key={s.id}>
                  <span className="what"><strong>{s.name}</strong>
                    <small>{s.started && day.format(s.started)} to {s.ended && day.format(s.ended)} · {s.done} of {s.tasks} tasks done · {s.points} pts</small></span>
                  <details className="confirm">
                    <summary>Delete</summary>
                    <form action={sprintAction} className="row">
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="id" value={s.id} />
                      <input type="hidden" name="op" value="delete" />
                      <span>Delete {s.name}? Its {s.tasks} tasks stay in the project, but the Velocity chart and your usual sprint size forget it.</span>
                      <button className="danger">Yes, delete</button>
                    </form>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        )}
        <Created id={created} project={project} from="backlog" stay={back} />
      </main>
    </>
  );
}
