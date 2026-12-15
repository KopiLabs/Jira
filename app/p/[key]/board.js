"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { moveIssue, bulkChange } from "../../../lib/actions.js";

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const PRIORITY_ORDER = ["Highest", "High", "Medium", "Low"];
const LANE = {
  assignee: (i) => i.username ?? "Unassigned",
  epic: (i) => i.epic ?? "No epic",
  priority: (i) => i.priority,
};

export default function Board({ issues, totals, limits, statuses, projectKey, projectId, today, group, users, sprints }) {
  const [busy, start] = useTransition();
  // a move changes the column, and a drag may also change the place in it
  const [shown, move] = useOptimistic(issues, (list, { id, status, beforeId }) => {
    const card = { ...list.find((i) => i.id === id), status };
    if (beforeId === undefined) return list.map((i) => (i.id === id ? card : i));
    const rest = list.filter((i) => i.id !== id);
    const at = rest.findIndex((i) => i.id === beforeId);
    rest.splice(at < 0 ? rest.length : at, 0, card);
    return rest;
  });
  const [picked, setPicked] = useState(null); // null = not selecting
  const router = useRouter();

  // shortcut: polling shows friends' changes within 10s; use websockets if that feels slow.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), 10_000);
    return () => clearInterval(t);
  }, [router]);

  const place = (id, status, beforeId) =>
    start(async () => {
      move({ id, status, beforeId });
      await moveIssue(id, status, beforeId);
    });
  const drop = (status, beforeId) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const id = Number(e.dataTransfer.getData("issue"));
    if (id && id !== beforeId) place(id, status, beforeId);
  };
  const toggle = (id) => setPicked((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id]));

  function applyBulk(e) {
    e.preventDefault();
    const changes = Object.fromEntries([...new FormData(e.currentTarget)].filter(([, v]) => v !== ""));
    start(async () => {
      await bulkChange(projectId, picked, changes);
      setPicked(null);
    });
  }

  const lanes = group
    ? [...new Set(shown.map(LANE[group]))].sort((a, b) =>
        group === "priority" ? PRIORITY_ORDER.indexOf(a) - PRIORITY_ORDER.indexOf(b) : a.localeCompare(b))
    : [null];

  const card = (i) => (
    <article key={i.id} className={`panel stripe p-${i.priority}${picked?.includes(i.id) ? " picked" : ""}`}
      draggable={!picked} onDragStart={(e) => e.dataTransfer.setData("issue", String(i.id))}
      onDragOver={(e) => e.preventDefault()} onDrop={picked ? undefined : drop(i.status, i.id)}>
      {picked && (
        <label className="pick"><input type="checkbox" checked={picked.includes(i.id)} onChange={() => toggle(i.id)} /> Select</label>
      )}
      {i.epic && <span className="tag Epic">{i.epic}</span>}
      <Link href={`/issue/${i.id}`} draggable={false}>{i.title}</Link>
      <small>
        <b className={`prio p-${i.priority}`}>{i.priority}</b> <span className="tag">{i.type}</span> {projectKey}-{i.num}
        {i.points != null && ` · ${i.points} pts`}{i.username && ` · ${i.username}`}
      </small>
      {i.labels && <small>{i.labels}</small>}
      {(i.subs > 0 || i.comments > 0 || i.files > 0) && (
        <small>
          {[i.subs > 0 && `${i.subs_done}/${i.subs} subtasks`, i.comments > 0 && count(i.comments, "comment"),
            i.files > 0 && count(i.files, "file")].filter(Boolean).join(" · ")}
        </small>
      )}
      {i.due && (
        <small className={i.due < today && i.status !== "Done" ? "late" : undefined}>
          {i.due < today && i.status !== "Done" ? "Overdue: " : "Due "}{shortDate.format(new Date(i.due))}
        </small>
      )}
      <select aria-label="Status" value={i.status} onChange={(e) => place(i.id, e.target.value)}>
        {statuses.map((s) => <option key={s}>{s}</option>)}
      </select>
    </article>
  );

  return (
    <>
      <div className="row">
        <button type="button" className="ghost" onClick={() => setPicked(picked ? null : [])}>
          {picked ? "Stop selecting" : "Select several"}
        </button>
        {picked && (
          <form onSubmit={applyBulk} className="row bulk">
            <strong>{picked.length} selected</strong>
            <select name="status" aria-label="Set status"><option value="">Status…</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select>
            <select name="priority" aria-label="Set priority"><option value="">Priority…</option>{PRIORITY_ORDER.map((p) => <option key={p}>{p}</option>)}</select>
            <select name="assignee_id" aria-label="Set assignee">
              <option value="">Assignee…</option><option value="none">Unassigned</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
            </select>
            <select name="sprint_id" aria-label="Move to">
              <option value="">Move to…</option><option value="none">Backlog</option>
              {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button disabled={!picked.length || busy}>Apply</button>
          </form>
        )}
      </div>
      {lanes.map((lane) => {
        const inLane = lane === null ? shown : shown.filter((i) => LANE[group](i) === lane);
        return (
          <div key={lane ?? "all"} className={lane === null ? undefined : "lane"}>
            {lane !== null && <h3>{lane} <small>{inLane.length}</small></h3>}
            <div className="board">
              {statuses.map((status) => {
                const column = inLane.filter((i) => i.status === status);
                // the true size of the column, adjusted for a card that is still being moved
                const size = (totals[status] ?? 0) + shown.filter((i) => i.status === status).length
                  - issues.filter((i) => i.status === status).length;
                const limit = limits[status];
                const over = limit && size > limit;
                return (
                  <section key={status} className={over ? "over" : undefined}
                    onDragOver={(e) => e.preventDefault()} onDrop={drop(status, null)}>
                    <h3>{status} <small>{limit ? `${size} / ${limit}` : column.length}</small></h3>
                    {over && <p className="over-note">Over the limit. Finish something first.</p>}
                    {column.map(card)}
                  </section>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
