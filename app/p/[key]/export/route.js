import { requireUser } from "../../../../lib/auth.js";
import { one, rows, statusesOf, exportRows } from "../../../../lib/core.js";

// A cell that starts with = + - @ would run as a formula when opened in Excel or Sheets, so it gets a leading quote.
const cell = (v) => {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export async function GET(request, { params }) {
  const { db } = await requireUser();
  const project = await one(db, "SELECT * FROM projects WHERE key = ?", String((await params).key).toUpperCase());
  if (!project) return new Response("Not found", { status: 404 });
  const issues = await exportRows(db, project);
  const json = new URL(request.url).searchParams.get("format") === "json";
  const name = `${project.key}-issues-${new Date().toISOString().slice(0, 10)}.${json ? "json" : "csv"}`;
  const headers = { "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" };
  if (json) {
    const sprints = await rows(db, "SELECT name, state, goal, started, ended, days FROM sprints WHERE project_id = ? ORDER BY id", project.id);
    return Response.json({ project: { key: project.key, name: project.name, description: project.description ?? "", columns: statusesOf(project) }, sprints, issues },
      { headers });
  }
  const head = Object.keys(issues[0] ?? { id: 0, title: 0, type: 0, priority: 0, status: 0, assignee: 0, reporter: 0, sprint: 0, epic: 0, points: 0,
    start: 0, due: 0, labels: 0, created: 0, updated: 0, finished: 0, description: 0 });
  const csv = [head.join(","), ...issues.map((i) => head.map((h) => cell(i[h])).join(","))].join("\r\n");
  return new Response(`﻿${csv}\r\n`, { headers: { ...headers, "content-type": "text/csv; charset=utf-8" } });
}
