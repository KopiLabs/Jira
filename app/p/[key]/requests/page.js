import Link from "next/link";
import { requireUser } from "../../../../lib/auth.js";
import { rows } from "../../../../lib/core.js";
import { addRequest, declineRequest } from "../../../../lib/actions.js";
import { Header, getProject } from "../../../../lib/ui.js";

export default async function Requests({ params, searchParams }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const { error, sent } = await searchParams;
  const base = `/p/${project.key}`;
  const all = await rows(db, `SELECT r.*, u.username, i.num FROM requests r JOIN users u ON u.id = r.user_id
    LEFT JOIN issues i ON i.id = r.issue_id WHERE r.project_id = ? ORDER BY r.id DESC LIMIT 200`, project.id);
  const waiting = all.filter((r) => r.state === "waiting").reverse();
  const decided = all.filter((r) => r.state !== "waiting").slice(0, 20);
  const from = (r) => `${r.username}${r.asked_by ? `, asked by ${r.asked_by}` : ""}`;
  return (
    <>
      <Header user={user} project={project} tab="requests" />
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        {sent && <p role="status">Request sent. It waits here until someone accepts or declines it.</p>}
        <form action={addRequest} className="stack panel">
          <h3>Ask for something</h3>
          <input type="hidden" name="project_id" value={project.id} />
          <input type="hidden" name="back" value={`${base}/requests`} />
          <label>What do you need?<input name="title" required maxLength={200} /></label>
          <label>Why does it matter?<textarea name="body" rows={3} maxLength={2000} /></label>
          <label>Who asked? (a customer or teammate, optional)<input name="asked_by" maxLength={80} /></label>
          <button>Send request</button>
        </form>
        <section className="panel">
          <h3>Waiting for a decision <small>{waiting.length}</small></h3>
          {waiting.length === 0 && <p className="empty">Nothing waiting.</p>}
          <ul className="list">
            {waiting.map((r) => (
              <li key={r.id}>
                <span className="what"><strong>{r.title}</strong><small>From {from(r)}</small>
                  {r.body && <span className="body">{r.body}</span>}</span>
                <span className="row">
                  <Link href={`${base}/new?from=backlog&request=${r.id}`} className="button">Accept</Link>
                  <form action={declineRequest} className="row">
                    <input type="hidden" name="id" value={r.id} />
                    <input type="hidden" name="back" value={`${base}/requests`} />
                    <input name="reason" required maxLength={200} placeholder="Reason for saying no" aria-label="Reason" />
                    <button className="ghost">Decline</button>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        </section>
        {decided.length > 0 && (
          <section className="panel">
            <h3>Recently decided</h3>
            <ul className="list">
              {decided.map((r) => (
                <li key={r.id}>
                  <span className="what"><strong>{r.title}</strong><small>From {from(r)}</small></span>
                  {r.state === "declined" ? <span className="pill">Declined: {r.reason}</span>
                    : r.num ? <Link href={`/issue/${r.issue_id}?from=backlog`} className="pill">Accepted as {project.key}-{r.num}</Link>
                    : <span className="pill">Accepted</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}
