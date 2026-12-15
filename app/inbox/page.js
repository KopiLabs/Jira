import Link from "next/link";
import { requireUser } from "../../lib/auth.js";
import { rows } from "../../lib/core.js";
import { markRead } from "../../lib/actions.js";
import { Header } from "../../lib/ui.js";

export default async function Inbox() {
  const { user, db } = await requireUser();
  const notes = await rows(db, `SELECT n.id, n.body, n.seen, n.issue_id, p.key || '-' || i.num AS code, i.title FROM notes n
    JOIN issues i ON i.id = n.issue_id JOIN projects p ON p.id = i.project_id
    WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 100`, user.id);
  return (
    <>
      <Header user={user} title="Inbox" />
      <main>
        <div className="row between">
          <span />
          <form action={markRead}><button className="ghost">Mark all read</button></form>
        </div>
        {notes.length === 0 && <p>Nothing yet. You hear about issues you report, own, comment on or are mentioned in.</p>}
        <ul className="list">
          {notes.map((n) => (
            <li key={n.id}>
              <span>{!n.seen && <b className="count">new</b>} <Link href={`/issue/${n.issue_id}?from=inbox`}>{n.code} {n.title}</Link></span>
              <small>{n.body}</small>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}
