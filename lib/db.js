import { createClient } from "@libsql/client";
import { setup } from "./core.js";
import { connectPg } from "./pg.js";

// DATABASE_URL picks the database:
//   postgresql://...   Postgres, such as Supabase
//   libsql://...       Turso
//   file:corkboard.db  a local SQLite file (the default)
export function getDb() {
  const g = globalThis; // survives hot reloads in `next dev`, so connections aren't leaked
  g.__corkboard ??= (async () => {
    const url = process.env.DATABASE_URL || "file:corkboard.db";
    const db = /^postgres(ql)?:/.test(url)
      ? await connectPg(url, { max: Number(process.env.DB_POOL_MAX) || 5 })
      : createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
    await setup(db);
    return db;
  })().catch((e) => {
    g.__corkboard = undefined;
    throw e;
  });
  return g.__corkboard;
}
