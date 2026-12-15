import Link from "next/link";
import { requireUser } from "../../../../lib/auth.js";
import { one, rows, statusesOf, burndown, TYPES, PRIORITIES } from "../../../../lib/core.js";
import { Burndown, Velocity, Flow, Split, HBars, COLORS } from "../../../../lib/charts.js";
import { Header, getProject } from "../../../../lib/ui.js";

const DAY = 86_400_000;
const PRIORITY_COLOR = { Highest: "#C9432A", High: "#E07B24", Medium: "#C9A100", Low: "#2F8F8A" };
const MIDDLE = ["#E0A526", "#D9822B", "#B5651D", "#8A6BBE"]; // columns between the first and Done
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default async function Reports({ params }) {
  const { user, db } = await requireUser();
  const project = await getProject(db, (await params).key);
  const columns = statusesOf(project);
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);

  const issues = await rows(db, `SELECT i.id, i.num, i.title, i.status, i.type, i.priority, i.due, i.created, i.updated, i.done_at,
    i.assignee_id, COALESCE(u.username, 'Unassigned') AS who FROM issues i LEFT JOIN users u ON u.id = i.assignee_id
    WHERE i.project_id = ? AND i.type != 'Epic'`, project.id);
  const doneAt = (i) => i.done_at ?? i.updated;
  const open = issues.filter((i) => i.status !== "Done");
  const done = issues.filter((i) => i.status === "Done");

  // headline numbers
  const finishedSince = (from, to = now) => done.filter((i) => doneAt(i) >= from && doneAt(i) < to);
  const thisWeek = finishedSince(now - 7 * DAY).length;
  const lastWeek = finishedSince(now - 14 * DAY, now - 7 * DAY).length;
  const overdue = open.filter((i) => i.due && i.due < today);
  const unassigned = open.filter((i) => i.who === "Unassigned");
  const recent = finishedSince(now - 30 * DAY);
  const cycle = recent.length ? recent.reduce((n, i) => n + (doneAt(i) - i.created), 0) / recent.length / DAY : null;

  // created vs finished, last 8 weeks (weeks start on Monday)
  const monday = (t) => { const d = new Date(t); d.setUTCHours(0, 0, 0, 0); return d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY; };
  const flow = Array.from({ length: 8 }, (_, k) => {
    const from = monday(now) - (7 - k) * 7 * DAY, to = from + 7 * DAY;
    return { label: short.format(from), created: issues.filter((i) => i.created >= from && i.created < to).length,
      done: finishedSince(from, to).length };
  });

  // sprint
  const sprint = await one(db, "SELECT * FROM sprints WHERE project_id = ? AND state = 'active' AND started IS NOT NULL", project.id);
  const inSprint = sprint ? await rows(db, "SELECT points, status, done_at, updated FROM issues WHERE sprint_id = ?", sprint.id) : [];
  const curve = sprint ? burndown(sprint, inSprint, now) : [];
  const nowPoint = curve.filter((d) => d.left !== null).at(-1);
  const gap = nowPoint ? round(nowPoint.left - nowPoint.ideal) : 0; // above zero means behind
  const daysLeft = sprint ? Math.max(0, Math.ceil((sprint.started + (sprint.days || 14) * DAY - now) / DAY)) : 0;
  const finished = await rows(db, `SELECT s.name, COALESCE(SUM(i.points), 0) AS points, COUNT(i.id) AS issues FROM sprints s
    LEFT JOIN issues i ON i.sprint_id = s.id AND i.status = 'Done' WHERE s.project_id = ? AND s.state = 'closed'
    GROUP BY s.id ORDER BY s.id DESC LIMIT 8`, project.id);

  // what needs a person's attention
  const stuck = open.filter((i) => i.status !== columns[0] && now - i.updated > 7 * DAY && !(i.due && i.due < today));
  const urgent = open.filter((i) => ["Highest", "High"].includes(i.priority) && i.who === "Unassigned");
  const days = (t) => Math.floor((now - t) / DAY);
  const attention = [
    ...overdue.sort((a, b) => a.due.localeCompare(b.due)).map((i) => ({ i, tag: "Overdue", why: `due ${short.format(Date.parse(i.due))}`, tone: "red" })),
    ...urgent.filter((i) => !overdue.includes(i)).map((i) => ({ i, tag: "No owner", why: `${i.priority} priority and nobody is on it`, tone: "amber" })),
    ...stuck.map((i) => ({ i, tag: "Stalled", why: `in ${i.status}, no change for ${plural(days(i.updated), "day")}`, tone: "amber" })),
  ];

  // breakdowns
  const middle = columns.slice(1, -1);
  const statusParts = columns.map((name, k) => ({ name, n: issues.filter((i) => i.status === name).length,
    color: k === 0 ? COLORS.muted : k === columns.length - 1 ? COLORS.done : MIDDLE[(k - 1) % MIDDLE.length] }));
  const people = [...new Set(issues.map((i) => i.who))].map((name) => ({ name, a: done.filter((i) => i.who === name).length,
    b: open.filter((i) => i.who === name).length })).sort((p, q) => q.a + q.b - (p.a + p.b));
  const count = (field, values) => values.map((v) => ({ name: v, n: open.filter((i) => i[field] === v).length }));

  return (
    <>
      <Header user={user} project={project} tab="reports" />
      <main className="wide reports">
        {issues.length === 0 ? (
          <section className="panel empty">
            <h3>Nothing to report yet</h3>
            <p>Reports fill in as you create and finish issues. Create a few and come back.</p>
          </section>
        ) : (
          <>
            <div className="kpis">
              <div className="kpi"><span>Open issues</span><b>{open.length}</b><small>of {issues.length} in total</small></div>
              <div className="kpi">
                <span>Finished this week</span><b>{thisWeek}</b>
                <small>{thisWeek === lastWeek ? `same as last week (${lastWeek})` : thisWeek > lastWeek ? `up from ${lastWeek} last week` : `down from ${lastWeek} last week`}</small>
              </div>
              <div className={`kpi${overdue.length ? " bad" : ""}`}><span>Overdue</span><b>{overdue.length}</b>
                <small>{overdue.length ? "past their due date" : "nothing is late"}</small></div>
              <div className={`kpi${unassigned.length ? " warn" : ""}`}><span>No owner</span><b>{unassigned.length}</b>
                <small>{unassigned.length ? "open and unassigned" : "everything has an owner"}</small></div>
              <div className="kpi"><span>Average time to finish</span><b>{cycle === null ? "None yet" : `${round(cycle)} days`}</b>
                <small>{cycle === null ? "finish something to see it" : `over ${plural(recent.length, "issue")} done in 30 days`}</small></div>
            </div>

            <div className="cols">
              <section className="panel">
                <h3>{sprint ? `${sprint.name} burndown` : "Burndown"}</h3>
                {sprint ? (
                  <>
                    <p className={`verdict ${gap > 0.5 ? "behind" : "fine"}`}>
                      <span aria-hidden="true">{gap > 0.5 ? "▲" : "✓"}</span>
                      {gap > 0.5 ? `Behind by ${gap} ${curve[0].unit}` : gap < -0.5 ? `Ahead by ${-gap} ${curve[0].unit}` : "On pace"}
                      <small>{plural(daysLeft, "day")} left{sprint.goal ? ` · Goal: ${sprint.goal}` : ""}</small>
                    </p>
                    <Burndown data={curve} />
                  </>
                ) : (
                  <p className="muted">No sprint is running. Start one in <Link href={`/p/${project.key}/backlog`}>the Backlog</Link> to see how it is going.</p>
                )}
              </section>
              <section className="panel">
                <h3>Velocity <small>what each sprint finished</small></h3>
                {finished.length ? <Velocity data={[...finished].reverse()} /> : <p className="muted">Finished sprints show up here, so you can plan the next one with real numbers.</p>}
              </section>
            </div>

            <div className="cols">
            <section className="panel">
              <h3>Created vs finished <small>last 8 weeks</small></h3>
              <Flow data={flow} />
              <p className="muted flow-note">
                {(() => { const c = flow.reduce((n, w) => n + w.created, 0), d = flow.reduce((n, w) => n + w.done, 0);
                  return c > d ? `You added ${c - d} more issues than you finished, so the pile is growing.` : c < d ? `You finished ${d - c} more than you added, so the pile is shrinking.` : "Work coming in matches work going out."; })()}
              </p>
            </section>

            <section className="panel">
              <h3>Needs attention <small>{attention.length ? plural(attention.length, "issue") : ""}</small></h3>
              {attention.length === 0 ? <p className="muted">Nothing is late, stalled or missing an owner.</p> : (
                <ul className="list attention">
                  {attention.slice(0, 6).map(({ i, tag, why, tone }) => (
                    <li key={`${tag}${i.id}`}>
                      <span className={`tag ${tone}`}>{tag}</span>
                      <span className="what"><Link href={`/issue/${i.id}?from=reports`}><strong>{project.key}-{i.num}</strong> {i.title}</Link><small>{why}</small></span>
                      <span className={`prio p-${i.priority}`}>{i.priority}</span>
                      <small>{i.who}</small>
                    </li>
                  ))}
                </ul>
              )}
              {attention.length > 6 && <p className="muted">and {attention.length - 6} more</p>}
            </section>

            </div>

            <section className="panel">
              <h3>Where the work is <small>all {issues.length} issues, by column</small></h3>
              <Split parts={statusParts} />
            </section>

            <div className="cols three">
              <section className="panel"><h3>Open work by priority</h3>
                <HBars rows={count("priority", PRIORITIES).map((r) => ({ ...r, color: PRIORITY_COLOR[r.name] }))} /></section>
              <section className="panel"><h3>Workload by person</h3>
                <HBars stacked aLabel="Done" bLabel="Open" rows={people} /></section>
              <section className="panel"><h3>Open work by type</h3>
                <HBars rows={count("type", TYPES.filter((t) => t !== "Epic"))} /></section>
            </div>
          </>
        )}
      </main>
    </>
  );
}

function round(n) {
  return Math.round(n * 10) / 10;
}
