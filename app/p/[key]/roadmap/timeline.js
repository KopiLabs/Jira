"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { patchIssue } from "../../../../lib/actions.js";

const DAY = 86_400_000;
const LABEL = 280; // width of the sticky name column
const PX = { weeks: 22, months: 7, quarters: 2.4 }; // pixels per day at each zoom
const PAD = { weeks: [21, 112], months: [30, 150], quarters: [60, 330] }; // days shown before today, after today
const utc = (d) => Date.parse(`${d}T00:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en", { month: "short", year: "2-digit", timeZone: "UTC" });
const monthStart = (t, add = 0) => Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth() + add, 1);
const mondayOnOrBefore = (t) => { const d = new Date(t).getUTCDay(); return t - ((d + 6) % 7) * DAY; };

function Panel({ item, statuses, users, onClose }) {
  const [f, setF] = useState({ title: item.title, start: item.start ?? "", due: item.due ?? "", status: item.status, assignee_id: item.assignee_id ?? "" });
  const [error, setError] = useState("");
  const [busy, run] = useTransition();
  const set = (k) => (e) => setF((old) => ({ ...old, [k]: e.target.value }));
  const isEpic = item.kind === "epic";
  function submit(e) {
    e.preventDefault();
    run(async () => {
      const res = await patchIssue(item.id, f);
      if (res?.error) setError(res.error); else onClose();
    });
  }
  return (
    <aside className="tl-panel" aria-label={`Edit ${item.title}`}>
      <div className="row between">
        <h3>{isEpic ? "Edit epic" : "Edit task"}</h3>
        <button type="button" className="ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <form onSubmit={submit} className="stack">
        <label>Title<input value={f.title} onChange={set("title")} required maxLength={200} autoFocus /></label>
        <div className="row">
          <label>Start{isEpic && " *"}<input type="date" value={f.start} onChange={set("start")} required={isEpic} /></label>
          <label>Due *<input type="date" value={f.due} onChange={set("due")} required /></label>
        </div>
        {!isEpic && !f.start && <small className="muted">No start date, so it shows as a marker on its due date. Add a start date to make it a bar.</small>}
        <label>Status<select value={f.status} onChange={set("status")}>{statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>Assignee<select value={f.assignee_id} onChange={set("assignee_id")}>
          <option value="">Unassigned</option>{users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}</select></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="row">
          <button disabled={busy}>{busy ? "Saving..." : "Save"}</button>
          <a href={`/issue/${item.id}?from=roadmap`} className="ghost">Open full page</a>
        </div>
      </form>
    </aside>
  );
}

export default function Timeline({ epics, bands, statuses, users, base, now }) {
  const router = useRouter();
  const [, run] = useTransition();
  const [zoom, setZoom] = useState("months");
  const [open, setOpen] = useState(() => new Set(epics.map((e) => e.id)));
  const [drafts, setDrafts] = useState({}); // dates while a bar is being dragged
  const [sel, setSel] = useState(null); // the bar being edited
  const [problem, setProblem] = useState("");
  const drag = useRef(null);
  const scroller = useRef(null);
  const px = PX[zoom];

  const dated = (item) => ({ ...item, ...drafts[item.id] });
  const everyDate = [...epics.flatMap((e) => [e.start, e.due, ...e.tasks.flatMap((t) => [t.start, t.due])]).filter(Boolean).map(utc),
    ...bands.flatMap((b) => [b.from, b.to])];
  const lo = Math.min(now - PAD[zoom][0] * DAY, ...everyDate);
  const hi = Math.max(now + PAD[zoom][1] * DAY, ...everyDate.map((t) => t + DAY));
  const origin = zoom === "weeks" ? mondayOnOrBefore(lo) : monthStart(lo);
  const end = zoom === "weeks" ? hi + 7 * DAY : monthStart(hi, 1);
  const x = (t) => ((t - origin) / DAY) * px;
  const width = x(end);

  const ticks = [];
  if (zoom === "weeks") for (let t = origin; t < end; t += 7 * DAY) ticks.push({ at: x(t), label: short.format(t) });
  else for (let t = origin; t < end; t = monthStart(t, 1)) {
    const month = new Date(t).getUTCMonth();
    ticks.push(zoom === "months" ? { at: x(t), label: monthName.format(t) }
      : { at: x(t), label: month % 3 === 0 ? `Q${month / 3 + 1} ${new Date(t).getUTCFullYear()}` : "", minor: month % 3 !== 0 });
  }

  useEffect(() => {
    scroller.current?.scrollTo({ left: Math.max(0, x(now) - 260) });
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  function begin(e, item, mode) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { item, mode, x0: e.clientX, moved: false,
      start: item.start ? utc(item.start) : null, due: utc(item.due) };
  }
  function move(e) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x0;
    if (Math.abs(dx) > 3) d.moved = true;
    if (!d.moved) return;
    const days = Math.round(dx / px) * DAY;
    let start = d.start, due = d.due;
    if (d.mode === "move") { due += days; if (start !== null) start += days; }
    if (d.mode === "left" && start !== null) start = Math.min(start + days, due);
    if (d.mode === "right") due = Math.max(due + days, start ?? -Infinity);
    d.result = { start: start === null ? null : iso(start), due: iso(due) };
    setDrafts((old) => ({ ...old, [d.item.id]: d.result }));
  }
  function finish() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) { setProblem(""); return setSel(d.item); }
    run(async () => {
      const res = await patchIssue(d.item.id, d.result.start ? { start: d.result.start, due: d.result.due } : { due: d.result.due });
      setProblem(res?.error ?? "");
      setDrafts((old) => { const rest = { ...old }; delete rest[d.item.id]; return rest; });
    });
  }
  const handlers = { onPointerMove: move, onPointerUp: finish, onPointerCancel: finish };

  // a plain function, not a component: a component declared here is a new type every render, so React would
  // remount the bar mid-drag and drop the pointer capture
  const bar = ({ item, className, label, handles, title }) => {
    const it = dated(item);
    const left = x(utc(it.start ?? it.due));
    const w = Math.max(x(utc(it.due) + DAY) - left, 14);
    return (
      <div key={item.id} className={`tl-bar ${className}${item.start ? "" : " point"}${sel?.id === item.id ? " sel" : ""}`}
        style={{ left, width: w }} tabIndex={0} role="button" title={title}
        onKeyDown={(e) => e.key === "Enter" && setSel(item)}
        onPointerDown={(e) => begin(e, item, "move")} {...handlers}>
        {handles && <span className="tl-grip left" onPointerDown={(e) => { e.stopPropagation(); begin(e, item, "left"); }} {...handlers} />}
        <span className="fill" style={{ width: `${item.pct ?? 0}%` }} />
        <span className="label">{label}</span>
        {handles && <span className="tl-grip right" onPointerDown={(e) => { e.stopPropagation(); begin(e, item, "right"); }} {...handlers} />}
      </div>
    );
  };

  const today = iso(now);
  const taskClass = (t) => t.status === "Done" ? "t-done" : t.due < today ? "t-late" : t.status === statuses[0] ? "t-todo" : "t-doing";
  const toggle = (id) => setOpen((old) => { const next = new Set(old); next.has(id) ? next.delete(id) : next.add(id); return next; });

  return (
    <>
      <div className="row between">
        <div className="seg" role="group" aria-label="Zoom">
          {["weeks", "months", "quarters"].map((z) => (
            <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}>{z[0].toUpperCase() + z.slice(1)}</button>
          ))}
        </div>
        <span className="legend">
          <b className="dot t-done" /> Done <b className="dot t-doing" /> In progress <b className="dot t-todo" /> To do <b className="dot t-late" /> Overdue
        </span>
        <button type="button" className="ghost" onClick={() => setOpen(open.size ? new Set() : new Set(epics.map((e) => e.id)))}>
          {open.size ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <p className="muted tl-hint">Click any bar to edit it. Drag a bar to move it, or drag either end to change its length.</p>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="tl panel" ref={scroller}>
        <div className="tl-inner" style={{ width: width + LABEL }}>
          <div className="tl-lines" style={{ left: LABEL, width }}>
            {ticks.map((t, i) => <i key={i} className={t.minor ? "minor" : undefined} style={{ left: t.at }} />)}
            <i className="today" style={{ left: x(now) }} />
          </div>
          <div className="tl-row head">
            <span className="tl-label" />
            <div className="tl-track">{ticks.map((t, i) => t.label && <span key={i} className="tick" style={{ left: t.at }}>{t.label}</span>)}</div>
          </div>
          {bands.length > 0 && (
            <div className="tl-row">
              <span className="tl-label muted">Sprints</span>
              <div className="tl-track">
                {bands.map((b) => (
                  <span key={b.name} className={`band ${b.state}`} style={{ left: x(b.from), width: x(b.to) - x(b.from) }}
                    title={`${b.name}: ${short.format(b.from)} to ${short.format(b.to)}`}>{b.name}</span>
                ))}
              </div>
            </div>
          )}
          {epics.map((e) => {
            const pct = e.total ? (e.done / e.total) * 100 : 0;
            const late = e.due < today && pct < 100;
            return [
              <div key={e.id} className="tl-row epic">
                <span className="tl-label">
                  <button type="button" className="ghost chev" aria-expanded={open.has(e.id)} aria-label={`${open.has(e.id) ? "Hide" : "Show"} tasks of ${e.title}`}
                    onClick={() => toggle(e.id)}>{open.has(e.id) ? "▾" : "▸"}</button>
                  <span className="what"><button type="button" className="name" onClick={() => setSel({ ...e, kind: "epic" })}><strong>{e.title}</strong></button>
                    <small>{e.tasks.length} {e.tasks.length === 1 ? "task" : "tasks"} · {e.done}/{e.total} done</small></span>
                </span>
                <div className="tl-track">
                  {bar({ item: { ...e, kind: "epic", pct }, handles: true, className: `epic-bar${late ? " late" : ""}${pct === 100 ? " done" : ""}`,
                    label: `${short.format(utc(dated(e).start))} to ${short.format(utc(dated(e).due))}`,
                    title: `${e.title}: ${e.done} of ${e.total} done${late ? ", past its due date" : ""}` })}
                </div>
              </div>,
              ...(open.has(e.id) ? e.tasks.map((t) => (
                <div key={t.id} className="tl-row task">
                  <span className="tl-label"><span className="what"><button type="button" className="name" onClick={() => setSel(t)}>{t.title}</button>
                    <small>{t.username ?? "Unassigned"} · {t.status}</small></span></span>
                  <div className="tl-track">
                    {bar({ item: t, handles: Boolean(t.start), className: taskClass(t), label: t.title,
                      title: `${t.title}: ${t.start ? `${short.format(utc(dated(t).start))} to ` : "due "}${short.format(utc(dated(t).due))}` })}
                  </div>
                </div>
              )) : []),
              ...(open.has(e.id) ? [<div key={`${e.id}-add`} className="tl-row task add">
                <span className="tl-label"><a href={`${base}/new?from=roadmap&parent=${e.id}`}>+ Add task</a>{e.tasks.length === 0 && <small className="muted">None yet</small>}</span>
                <div className="tl-track" /></div>] : []),
            ];
          })}
        </div>
      </div>
      {sel && <Panel key={sel.id} item={sel} statuses={statuses} users={users} onClose={() => setSel(null)} />}
    </>
  );
}
