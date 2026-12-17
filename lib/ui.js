import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "./db.js";
import { one, rows } from "./core.js";
import Shortcuts from "./shortcuts.js";
import { logout } from "./actions.js";

export async function getProject(db, key) {
  return (await one(db, "SELECT * FROM projects WHERE key = ?", String(key).toUpperCase())) ?? notFound();
}

// Small line icons for the sidebar
const ICONS = {
  home: "M2 7l6-5 6 5v7H2z", inbox: "M2 9h3l1 2h4l1-2h3M2 9l2-6h8l2 6v5H2z",
  board: "M2 2h3v12H2zM7 2h3v8H7zM12 2h2v10h-2z", backlog: "M2 4h12M2 8h12M2 12h8",
  roadmap: "M2 4h7M5 8h8M3 12h6", reports: "M2 14h12M4 11V7M8 11V3M12 11V9",
  requests: "M2 3h12v8H8l-3 3v-3H2z", finance: "M2 4h12v9H2zM2 7h12M5 10.5h2",
  settings: "M2 5h12M2 11h12M6 3v4M10 9v4",};
const Item = ({ href, icon, label, current, badge }) => (
  <Link href={href} aria-current={current ? "page" : undefined}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d={ICONS[icon]} /></svg>
    {label}
    {badge > 0 && <b className="count">{badge}</b>}
  </Link>
);

// Sidebar and top bar for every signed-in page.
export async function Header({ user, project, tab, title = tab }) {
  const db = await getDb();
  const { n } = await one(db, "SELECT COUNT(*) AS n FROM notes WHERE user_id = ? AND seen = 0", user.id);
  const projects = await rows(db, "SELECT key, name FROM projects ORDER BY name");
  const base = project && `/p/${project.key}`;
  const waiting = project
    ? (await one(db, "SELECT COUNT(*) AS n FROM requests WHERE project_id = ? AND state = 'waiting'", project.id)).n : 0;
  return (
    <>
      <Shortcuts base={base} />
      <aside className="side">
        <Link href="/" className="brand"><img src="/icon.svg" alt="" width="26" height="26" />Corkboard</Link>
        <Item href="/" icon="home" label="Home" current={title === "Home"} />
        <Item href="/inbox" icon="inbox" label="Inbox" current={title === "Inbox"} badge={n} />
        <Item href="/finance" icon="finance" label="Finance" current={title === "Finance"} />
        <h4>Project</h4>
        {/* keyed so the list closes after you pick one */}
        <details className="switch" key={`${project?.key}-${tab}`}>
          <summary>
            {project ? <><b className="key">{project.key}</b><span>{project.name}</span></> : <span>Choose a project</span>}
          </summary>
          <div>
            {projects.map((p) => (
              <Link key={p.key} href={`/p/${p.key}`} aria-current={project?.key === p.key ? "true" : undefined}>
                <b className="key">{p.key}</b>{p.name}
              </Link>
            ))}
            <Link href="/">+ New project</Link>
          </div>
        </details>
        {project && ["board", "backlog", "requests", "roadmap", "reports", "settings"].map((t) => (
          <Item key={t} href={t === "board" ? base : `${base}/${t}`} icon={t} label={t[0].toUpperCase() + t.slice(1)} current={tab === t} badge={t === "requests" ? waiting : 0} />
        ))}
        <p className="keys">Keys: <kbd>C</kbd> new, <kbd>B</kbd> board, <kbd>L</kbd> backlog, <kbd>/</kbd> search</p>
        <div className="me">
          <Link href="/account"><span className="avatar">{user.username.slice(0, 2)}</span>{user.username}</Link>
          <form action={logout}><button className="ghost">Log out</button></form>
        </div>
      </aside>
      <header className="top">
        <h1>
          {project && <><Link href={base}>{project.name}</Link><i>/</i></>}
          <span>{title}</span>
        </h1>
        <form action="/search" role="search"><input name="q" placeholder="Search all issues" aria-label="Search all issues" /></form>
      </header>
    </>
  );
}

export const Options = ({ list }) => list.map((v) => <option key={v}>{v}</option>);

export function CreateLink({ project, from = "board", type, parent, label = "+ Create issue" }) {
  const query = new URLSearchParams({ from, ...(type && { type }), ...(parent && { parent }) });
  return <Link href={`/p/${project.key}/new?${query}`} className="button">{label}</Link>;
}

// Confirmation after the create form sends you back.
export async function Created({ id, project, from, stay }) {
  const issue = id && (await one(await getDb(), "SELECT id, num FROM issues WHERE id = ? AND project_id = ?", Number(id) || 0, project.id));
  if (!issue) return null;
  return (
    <div className="toast" role="status" key={issue.id}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M7 12.5l3.5 3.5L17 9" /></svg>
      <strong>{project.key}-{issue.num} created</strong>
      <Link href={`/issue/${issue.id}?from=${from}`} className="button">Open it</Link>
      <Link href={stay} replace scroll={false}>Dismiss</Link>
    </div>
  );
}
