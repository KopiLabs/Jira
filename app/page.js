import Link from "next/link";
import { requireUser } from "../lib/auth.js";
import { rows } from "../lib/core.js";
import { addProject } from "../lib/actions.js";
import { Header } from "../lib/ui.js";

export default async function Home({ searchParams }) {
  const { user, db } = await requireUser();
  const { error } = await searchParams;
  const projects = await rows(db, `SELECT p.*, COUNT(i.id) AS open FROM projects p
    LEFT JOIN issues i ON i.project_id = p.id AND i.status != 'Done' GROUP BY p.id ORDER BY p.name`);
  const mine = await rows(db, `SELECT i.id, i.num, i.title, i.status, i.priority, i.due, p.key FROM issues i
    JOIN projects p ON p.id = i.project_id WHERE i.assignee_id = ? AND i.status != 'Done'
    ORDER BY i.due IS NULL, i.due, i.updated DESC`, user.id);
  const today = new Date().toISOString().slice(0, 10);
  const late = mine.filter((i) => i.due && i.due < today);
  return (
    <>
      <Header user={user} title="Home" />
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {late.length > 0 && (
          <Link href={`/issue/${late[0].id}?from=home`} className="banner">
            <span>{late.length} of your tasks {late.length === 1 ? "is" : "are"} overdue</span><span>Review →</span>
          </Link>
        )}
        <div className="panel stats">
          <div><small>Assigned to you</small><b>{mine.length}</b><small>still open</small></div>
          <div className={late.length ? "alert" : undefined}><small>Overdue</small><b>{late.length}</b><small>past due date</small></div>
          <div><small>Open issues</small><b>{projects.reduce((n, p) => n + p.open, 0)}</b><small>across all projects</small></div>
          <div><small>Projects</small><b>{projects.length}</b><small>in this workspace</small></div>
        </div>
        <div className="split">
          <section className="panel">
            <h3>Your tasks</h3>
            {mine.length === 0 && <p>Nothing assigned to you.</p>}
            <ul className="list">
              {mine.map((i) => (
                <li key={i.id} className={`stripe p-${i.priority}`}>
                  <span><Link href={`/issue/${i.id}?from=home`}>{i.title}</Link>
                    <small><b className={`prio p-${i.priority}`}>{i.priority}</b> {i.key}-{i.num}{i.due && ` · due ${i.due}`}</small></span>
                  <span className="pill">{i.status}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="panel">
            <h3>Projects</h3>
            <ul className="list">
              {projects.map((p) => (
                <li key={p.id}><Link href={`/p/${p.key}`}>{p.name}</Link><span className="pill">{p.open} open</span></li>
              ))}
            </ul>
            <form action={addProject} className="stack">
              <input name="name" placeholder="Project name" required maxLength={60} aria-label="Project name" />
              <input name="key" placeholder="Key, e.g. HOME" required maxLength={6} aria-label="Project key" />
              <button>New project</button>
            </form>
          </section>
        </div>
      </main>
    </>
  );
}
