import Link from "next/link";
import { requireUser } from "../../../../lib/auth.js";
import { rows, statusesOf, limitsOf } from "../../../../lib/core.js";
import { saveProject, removeProject } from "../../../../lib/actions.js";
import { Header, getProject } from "../../../../lib/ui.js";

const SECTIONS = [["general", "General"], ["board", "Board"], ["people", "People"], ["export", "Export"], ["danger", "Danger zone"]];

export default async function Settings({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const { error, saved } = await searchParams;
  const base = `/p/${project.key}`;
  const columns = statusesOf(project);
  const people = await rows(db, `SELECT u.id, u.username, COALESCE(SUM(CASE WHEN i.status != 'Done' THEN 1 ELSE 0 END), 0) AS open, COALESCE(SUM(CASE WHEN i.status = 'Done' THEN 1 ELSE 0 END), 0) AS done
    FROM users u LEFT JOIN issues i ON i.assignee_id = u.id AND i.project_id = ? AND i.type != 'Epic' GROUP BY u.id ORDER BY u.username`, project.id);
  const { n: total } = (await rows(db, "SELECT COUNT(*) AS n FROM issues WHERE project_id = ?", project.id))[0];
  const Saved = ({ id }) => (saved === id ? <p role="status" className="saved-note">Saved</p> : null);
  // every card saves on its own, and the key resets the fields to what is stored
  const Card = ({ id, title, hint, children }) => (
    <section className="panel setting" id={id}>
      <h3>{title}</h3>
      {hint && <p className="muted">{hint}</p>}
      {children}
    </section>
  );
  const Hidden = ({ section }) => (
    <>
      <input type="hidden" name="id" value={project.id} />
      <input type="hidden" name="back" value={`${base}/settings`} />
      <input type="hidden" name="section" value={section} />
    </>
  );

  return (
    <>
      <Header user={user} project={project} tab="settings" />
      <main className="wide settings">
        <nav className="jump" aria-label="Settings sections">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className={id === "danger" ? "red" : undefined}>{label}</a>)}
        </nav>
        {error && <p className="error" role="alert">{error}</p>}

        <Card id="general" title="General" hint="The basics of this project.">
          <form action={saveProject} className="stack" key={`${project.name}|${project.description}|${project.sprint_days}`}>
            <Hidden section="general" />
            <label>Project name<input name="name" defaultValue={project.name} required maxLength={60} /></label>
            <label>Description<textarea name="description" rows={3} maxLength={500} defaultValue={project.description ?? ""}
              placeholder="What is this project for? Shown to anyone you work with." /></label>
            <div className="row">
              <label>Project key<input value={project.key} disabled aria-describedby="key-hint" /></label>
              <label>Default sprint length (days)<input name="sprint_days" type="number" min="1" max="60" defaultValue={project.sprint_days ?? 14} /></label>
            </div>
            <small id="key-hint">The key starts every issue ID, like {project.key}-12. It can&apos;t be changed.</small>
            <div className="row"><button>Save general</button><Saved id="general" /></div>
          </form>
        </Card>

        <Card id="board" title="Board" hint="How your columns work.">
          <form action={saveProject} className="stack" key={`${project.statuses}|${project.limits}|${project.hide_days}`}>
            <Hidden section="board" />
            <label>Columns before Done, one per line
              <textarea name="columns" rows={6} defaultValue={columns.slice(0, -1).join("\n")} required />
            </label>
            <small>Done is always the last column. Issues in a column you remove or rename move to the first one.</small>
            <h4>Work-in-progress limits</h4>
            <small>The board warns you when a column holds more than this. Leave empty for no limit.</small>
            <div className="grid">
              {columns.slice(0, -1).map((c) => (
                <label key={c}>{c}<input name={`limit:${c}`} type="number" min="1" max="99" defaultValue={limitsOf(project)[c] ?? ""} /></label>
              ))}
            </div>
            <label className="narrow">Hide Done cards after (days)
              <input name="hide_days" type="number" min="1" max="365" defaultValue={project.hide_days ?? 14} />
            </label>
            <small>Older Done cards leave the board but stay in the backlog, reports and search. A running sprint always shows its own.</small>
            <div className="row"><button>Save board</button><Saved id="board" /></div>
          </form>
        </Card>

        <Card id="people" title="People" hint="Everyone with an account can work in every project. Here is who is carrying what in this one.">
          <table className="people">
            <thead><tr><th>Person</th><th>Open</th><th>Done</th></tr></thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.id}><td>{p.username}{p.id === user.id && <small> you</small>}</td><td>{p.open}</td><td>{p.done}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted">To add a friend, share the sign-up link and invite code. Manage your own login in <Link href="/account">Account</Link>.</p>
        </Card>

        <Card id="export" title="Export" hint={`Download all ${total} issues, for a backup or to open in a spreadsheet.`}>
          <div className="row">
            <a className="button" href={`${base}/export`} download>Download CSV</a>
            <a className="button ghost" href={`${base}/export?format=json`} download>Download JSON</a>
          </div>
        </Card>

        <Card id="danger" title="Danger zone" hint="These can't be undone.">
          <details className="confirm">
            <summary>Delete this project</summary>
            <form action={removeProject} className="stack">
              <input type="hidden" name="id" value={project.id} />
              <input type="hidden" name="back" value={`${base}/settings`} />
              <p>This permanently deletes <strong>{project.name}</strong> with its {total} issues, sprints, comments, files and requests. Export first if you might want them.</p>
              <label>Type <strong>{project.key}</strong> to confirm
                <input name="confirm" required autoComplete="off" placeholder={project.key} />
              </label>
              <button className="danger">Delete project forever</button>
            </form>
          </details>
        </Card>
      </main>
    </>
  );
}
