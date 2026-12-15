"use client";
import { useState, useTransition } from "react";
import { addToSprint } from "../../../lib/actions.js";

// Pull work into the running sprint without leaving the board. `items` come in backlog order.
export default function AddFromBacklog({ items, sprintId, projectKey, points, usual }) {
  const [q, setQ] = useState("");
  const [busy, start] = useTransition();
  const found = items.filter((i) => `${projectKey}-${i.num} ${i.title}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <details className="from-backlog">
      <summary>+ Add from backlog</summary>
      <div className="panel">
        <p className={usual && points > usual ? "late" : undefined}>
          This sprint has {points} pts{usual ? `. Your team usually finishes about ${usual}.` : "."}
        </p>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the backlog" aria-label="Search the backlog" />
        <ul className="list">
          {found.slice(0, 15).map((i) => (
            <li key={i.id} className={`stripe p-${i.priority}`}>
              <span className="what">
                <strong>{i.title}</strong>
                <small>
                  {projectKey}-{i.num} · {i.priority} · {i.points ?? "no"} pts
                  {(i.points == null || i.words < 20) && <b className="gap">Not ready</b>}
                </small>
              </span>
              <button type="button" disabled={busy} onClick={() => start(() => addToSprint(i.id, sprintId))}>Add</button>
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="empty">{items.length ? "No match." : "The backlog is empty."}</p>}
        {found.length > 15 && <small>Showing the top 15. Search to find others.</small>}
      </div>
    </details>
  );
}
