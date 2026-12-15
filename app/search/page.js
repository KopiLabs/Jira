import Link from "next/link";
import { requireUser } from "../../lib/auth.js";
import { rows } from "../../lib/core.js";
import { Header } from "../../lib/ui.js";

export default async function Search({ searchParams }) {
  const { user, db } = await requireUser();
  const q = String((await searchParams).q ?? "").trim().slice(0, 100);
  const found = q ? await rows(db, `SELECT i.id, i.title, i.status, i.type, i.priority, p.key || '-' || i.num AS code FROM issues i
    JOIN projects p ON p.id = i.project_id
    WHERE lower(p.key || '-' || i.num || ' ' || i.title || ' ' || COALESCE(i.plain, i.description) || ' ' || i.labels) LIKE '%' || lower(?) || '%' ESCAPE '\\'
    ORDER BY i.updated DESC LIMIT 100`, q.replace(/[\\%_]/g, '\\$&')) : [];
  return (
    <>
      <Header user={user} title="Search" />
      <main>
        <h2>{q ? `${found.length} results for “${q}”` : "Type something in the search box."}</h2>
        <ul className="list">
          {found.map((i) => (
            <li key={i.id} className={`stripe p-${i.priority}`}><Link href={`/issue/${i.id}`}>{i.code} {i.title}</Link><small><b className={`prio p-${i.priority}`}>{i.priority}</b> {i.type} · {i.status}</small></li>
          ))}
        </ul>
      </main>
    </>
  );
}
