// Gives a Postgres connection the same small interface as @libsql/client, so the rest of the app doesn't care which one it has.
//   db.execute({ sql, args } | sql)  ->  { rows, rowsAffected }
//   db.batch([stmt, ...])            ->  runs them in one transaction
//   db.executeMultiple(sql)          ->  runs several statements with no parameters
// `driver` is { query(text, params), exec(text), transaction(fn) }, which node-postgres and PGlite both fit below.

// the app writes SQLite-style placeholders: "?" in order, and "?1" when the same value is used again
const numbered = (sql) => {
  let n = 0;
  return sql.replace(/\?(\d+)?/g, (_, d) => `$${d ?? ++n}`);
};

export function pgDb(driver) {
  const run = async (q, stmt) => {
    const { sql, args = [] } = typeof stmt === "string" ? { sql: stmt } : stmt;
    let r;
    try {
      r = await q(numbered(sql), args.map((v) => (v === undefined ? null : v)));
    } catch (e) {
      e.message += `\n  in: ${numbered(sql).replace(/\s+/g, " ").slice(0, 300)}`;
      throw e;
    }
    return { rows: r.rows, rowsAffected: r.rowCount ?? r.affectedRows ?? 0 };
  };
  return {
    dialect: "pg",
    execute: (stmt) => run(driver.query, stmt),
    batch: (stmts) => driver.transaction(async (q) => {
      const out = [];
      for (const s of stmts) out.push(await run(q, s));
      return out;
    }),
    executeMultiple: (sql) => driver.exec(sql),
    close: () => driver.close?.(),
  };
}

// node-postgres. Imported on demand so a SQLite-only setup never loads it.
export async function connectPg(url, { max = 5 } = {}) {
  const { default: pg } = await import("pg");
  pg.types.setTypeParser(20, Number); // bigint (ids, millisecond times, counts)
  pg.types.setTypeParser(1700, Number); // numeric (what SUM gives)
  const u = new URL(url);
  const local = ["localhost", "127.0.0.1", "::1"].includes(u.hostname);
  u.searchParams.delete("sslmode"); // node-postgres would turn "require" into strict certificate checks
  const pool = new pg.Pool({ connectionString: u.toString(), max, ssl: local ? false : { rejectUnauthorized: false } });
  pool.on("error", () => {}); // an idle connection dropped by the pooler must not crash the server
  const query = (text, params) => pool.query(text, params);
  return pgDb({
    query,
    exec: (text) => pool.query(text),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn((t, p) => client.query(t, p));
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  });
}

// PGlite: a real Postgres running inside Node, used by the tests.
export function pglite(pg) {
  return pgDb({
    query: (text, params) => pg.query(text, params),
    exec: (text) => pg.exec(text),
    transaction: (fn) => pg.transaction((tx) => fn((t, p) => tx.query(t, p))),
    close: () => pg.close(),
  });
}
