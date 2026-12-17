import { currentUser } from "../../../../lib/auth.js";
import { getDb } from "../../../../lib/db.js";
import { one } from "../../../../lib/core.js";

export async function GET(_req, { params }) {
  if (!(await currentUser())) return new Response("Sign in first", { status: 401 });
  const file = await one(await getDb(), "SELECT name, data FROM receipts WHERE id = ?", Number((await params).id) || 0);
  if (!file) return new Response("Not found", { status: 404 });
  // always a download, so an uploaded file can never run as a page on this site
  return new Response(Buffer.from(file.data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
