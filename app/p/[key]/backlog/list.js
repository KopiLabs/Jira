"use client";
import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import { rankInBacklog, quickEdit, sprintAction } from "../../../../lib/actions.js";

const PRIORITIES = ["Highest", "High", "Medium", "Low"];
// what an issue still lacks before a sprint should take it on
const gaps = (i) => [i.points == null && "points", i.words < 20 && "a description"].filter(Boolean);
const sum = (list) => list.reduce((n, i) => n + (i.points ?? 0), 0);

export default function BacklogList({ issues, sprints, users, projectKey, usual, sprintDays = 14 }) {
  const [busy, start] = useTransition();
  const [shown, apply] = useOptimistic(issues, (list, { id, patch, beforeId }) => {
    const item = { ...list.find((i) => i.id === id), ...patch };
    if (beforeId === undefined) return list.map((i) => (i.id === id ? item : i));
    const rest = list.filter((i) => i.id !== id);
    const at = rest.findIndex((i) => i.id === beforeId);
    rest.splice(at < 0 ? rest.length : at, 0, item);
    return rest;
  });
  const [filter, setFilter] = useState({ q: "", priority: "", who: "", type: "", done: false, unready: false });
  const set = (key) => (e) => setFilter({ ...filter, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const back = `/p/${projectKey}/backlog`;

  const visible = (i) =>
    (filter.done || i.status !== "Done" || i.sprint_id != null) &&
    (!filter.q || `${projectKey}-${i.num} ${i.title} ${i.labels}`.toLowerCase().includes(filter.q.toLowerCase())) &&
    (!filter.priority || i.priority === filter.priority) && (!filter.type || i.type === filter.type) &&
    (!filter.who || String(i.assignee_id ?? "none") === filter.who) && (!filter.unready || gaps(i).length > 0);

  const move = (id, sprintId, beforeId) =>
    start(async () => {
      apply({ id, patch: { sprint_id: sprintId }, beforeId });
      await rankInBacklog(id, sprintId, beforeId);
    });
  const edit = (id, field, value) =>
    start(async () => {
      apply({ id, patch: { [field]: value === "" ? null : field === "priority" ? value : Number(value) } });
      await quickEdit(id, field, value);
    });
  const drop = (sprintId, beforeId) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const id = Number(e.dataTransfer.getData("issue"));
    if (id && id !== beforeId) move(id, sprintId, beforeId);
  };

  const row = (i, list, at) => (
    <li key={i.id} className={`stripe p-${i.priority} backlog-row`} draggable
      onDragStart={(e) => e.dataTransfer.setData("issue", String(i.id))}
      onDragOver={(e) => e.preventDefault()} onDrop={drop(i.sprint_id, i.id)}>
      <span className="nudge">
        <button type="button" className="ghost" aria-label="Move up" disabled={busy || at === 0}
          onClick={() => move(i.id, i.sprint_id, list[at - 1].id)}>↑</button>
        <button type="button" className="ghost" aria-label="Move down" disabled={busy || at === list.length - 1}
          onClick={() => move(i.id, i.sprint_id, list[at + 2]?.id ?? null)}>↓</button>
      </span>
      <span className="what">
        <Link href={`/issue/${i.id}?from=backlog`} draggable={false}>{i.title}</Link>
        <small>
          {projectKey}-{i.num} · {i.type} · {i.status}
          {gaps(i).length > 0 && i.status !== "Done" && <b className="gap">Needs {gaps(i).join(" and ")}</b>}
        </small>
      </span>
      <select aria-label="Priority" value={i.priority} onChange={(e) => edit(i.id, "priority", e.target.value)}>
        {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
      </select>
      <input key={`p${i.points}`} type="number" min="0" max="999" aria-label="Points" placeholder="pts" className="points"
        defaultValue={i.points ?? ""} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        onBlur={(e) => e.target.value !== String(i.points ?? "") && edit(i.id, "points", e.target.value)} />
      <select aria-label="Assignee" value={i.assignee_id ?? ""} onChange={(e) => edit(i.id, "assignee_id", e.target.value)}>
        <option value="">Unassigned</option>
        {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
      </select>
      <select aria-label="Sprint" value={i.sprint_id ?? ""}
        onChange={(e) => move(i.id, e.target.value ? Number(e.target.value) : null, null)}>
        <option value="">Backlog</option>
        {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </li>
  );

  return (
    <>
      <div className="row">
        <input value={filter.q} onChange={set("q")} placeholder="Search the backlog" aria-label="Search the backlog" />
        <select value={filter.priority} onChange={set("priority")} aria-label="Filter by priority">
          <option value="">All priorities</option>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select value={filter.who} onChange={set("who")} aria-label="Filter by assignee">
          <option value="">Anyone</option><option value="none">Unassigned</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
        </select>
        <select value={filter.type} onChange={set("type")} aria-label="Filter by type">
          <option value="">All types</option>{["Task", "Story", "Bug", "Epic", "Subtask"].map((t) => <option key={t}>{t}</option>)}
        </select>
        <label className="check"><input type="checkbox" checked={filter.unready} onChange={set("unready")} /> Not ready only</label>
        <label className="check"><input type="checkbox" checked={filter.done} onChange={set("done")} /> Show done</label>
      </div>
      {[...sprints, { id: null, name: "Backlog" }].map((g) => {
        const all = shown.filter((i) => i.sprint_id === g.id);
        const list = all.filter(visible);
        const points = sum(all);
        const notReady = all.filter((i) => i.status !== "Done" && gaps(i).length).length;
        const over = g.id && usual && points > usual;
        return (
          <section key={g.id ?? "backlog"} className="panel" onDragOver={(e) => e.preventDefault()} onDrop={drop(g.id, null)}>
            <div className="row between">
              <h3>{g.name} <small>{all.length} issues · {points} pts{g.state === "active" && " · running"}</small></h3>
              {g.id && g.state !== "active" && (
                <details className="confirm">
                  <summary>Delete</summary>
                  <form action={sprintAction} className="row">
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="id" value={g.id} />
                    <input type="hidden" name="op" value="delete" />
                    <span>Delete {g.name}? Its {all.length} tasks go back to the backlog.</span>
                    <button className="danger">Yes, delete</button>
                  </form>
                </details>
              )}
              {g.id && (
                <form action={sprintAction} className="row">
                  <input type="hidden" name="back" value={back} />
                  <input type="hidden" name="id" value={g.id} />
                  <input type="hidden" name="op" value={g.state === "active" ? "complete" : "start"} />
                  {g.state !== "active" && (
                    <>
                      <input name="goal" defaultValue={g.goal ?? ""} maxLength={200} placeholder="Sprint goal (optional)" aria-label="Sprint goal" />
                      <label>Days <input name="days" type="number" min="1" max="60" defaultValue={sprintDays} className="short" /></label>
                    </>
                  )}
                  <button>{g.state === "active" ? "Complete sprint" : "Start sprint"}</button>
                </form>
              )}
            </div>
            {g.id && (
              <div className={over ? "capacity over" : "capacity"}>
                {usual ? (
                  <>
                    <meter max={Math.max(usual, points)} value={points} aria-label="Sprint load" />
                    <span>{points} of about {usual} pts your team usually finishes{over && `. ${points - usual} too many.`}</span>
                  </>
                ) : <span>Finish a sprint to see how much your team can usually take on.</span>}
                {notReady > 0 && <b className="gap">{notReady} not ready</b>}
              </div>
            )}
            <ul className="list">{list.map((i, at) => row(i, list, at))}</ul>
            {list.length === 0 && <p className="empty">{all.length ? "Nothing matches the filters." : "Drag issues here."}</p>}
          </section>
        );
      })}
    </>
  );
}
