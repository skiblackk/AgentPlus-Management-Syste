#!/usr/bin/env node
/**
 * Record migrations that were applied by hand in `__drizzle_migrations`.
 *
 * drizzle-kit decides what to run from the newest `created_at` in that table: anything whose
 * journal timestamp is later gets executed again. When a migration is applied as raw SQL, the
 * ledger never learns about it, so the next `drizzle-kit migrate` replays it - and a
 * non-idempotent file such as `0010_research_collaboration.sql` then fails on a duplicate column.
 *
 * This only writes rows for migrations whose objects are actually present, so a database that is
 * genuinely missing a migration is reported instead of silently marked as done.
 *
 *   node scripts/sync-migration-ledger.mjs --url "$DATABASE_URL" [--dry-run] [--journal <path>]
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function option(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1];
}

const dryRun = process.argv.includes("--dry-run");
const url = option("--url") ?? process.env.DATABASE_URL;
const journalPath = resolve(root, option("--journal") ?? "drizzle/meta/_journal.json");

if (!url) {
  console.error("No database URL. Pass --url or set DATABASE_URL.");
  process.exit(2);
}

/** Objects a migration is expected to have created, read straight from its SQL. */
function objectsIn(sql) {
  const tables = [...sql.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+`([^`]+)`/gi)].map(match => match[1]);
  const columns = [...sql.matchAll(/ALTER TABLE\s+`([^`]+)`\s+ADD\s+(?:COLUMN\s+)?`([^`]+)`/gi)].map(match => ({
    table: match[1],
    column: match[2],
  }));
  return { tables, columns };
}

const journal = JSON.parse(readFileSync(journalPath, "utf8"));
const entries = [...journal.entries].sort((a, b) => a.idx - b.idx).map(entry => {
  const sql = readFileSync(join(root, "drizzle", `${entry.tag}.sql`), "utf8");
  return {
    tag: entry.tag,
    when: entry.when,
    hash: createHash("sha256").update(sql).digest("hex"),
    ...objectsIn(sql),
  };
});

// TiDB Cloud rejects unencrypted connections, while a local MariaDB usually has
// no certificate to negotiate, so TLS is used for anything off the loopback.
const target = new URL(url.replace(/^mysql:\/\//, "http://"));
const isLoopback = ["localhost", "127.0.0.1", "::1"].includes(target.hostname);
const connection = await mysql.createConnection({
  host: target.hostname,
  port: Number(target.port || 3306),
  user: decodeURIComponent(target.username),
  password: decodeURIComponent(target.password),
  database: target.pathname.slice(1) || undefined,
  ...(isLoopback ? {} : { ssl: { minVersion: "TLSv1.2" } }),
});
try {
  const [[ledger]] = await connection.query(
    "select count(*) as found from information_schema.tables where table_schema = database() and table_name = '__drizzle_migrations'"
  );
  if (!ledger.found) {
    console.log("No __drizzle_migrations table yet; drizzle-kit will create it and apply every migration.");
    process.exit(0);
  }

  const [[newest]] = await connection.query("select max(created_at) as newest from __drizzle_migrations");
  const recorded = newest.newest === null ? 0 : Number(newest.newest);
  const known = entries.find(entry => entry.when === recorded);
  console.log(`Ledger records migrations up to ${recorded}${known ? ` (${known.tag})` : ""}.`);

  const pending = entries.filter(entry => entry.when > recorded);
  if (pending.length === 0) {
    console.log("Ledger is current; nothing to record.");
    process.exit(0);
  }

  const [tableRows] = await connection.query(
    "select table_name as name from information_schema.tables where table_schema = database()"
  );
  const tables = new Set(tableRows.map(row => String(row.name).toLowerCase()));
  const [columnRows] = await connection.query(
    "select table_name as tbl, column_name as col from information_schema.columns where table_schema = database()"
  );
  const columns = new Set(columnRows.map(row => `${String(row.tbl).toLowerCase()}.${String(row.col).toLowerCase()}`));

  let recordedCount = 0;
  for (const entry of pending) {
    const missing = [
      ...entry.tables.filter(table => !tables.has(table.toLowerCase())).map(table => `table ${table}`),
      ...entry.columns
        .filter(column => !columns.has(`${column.table.toLowerCase()}.${column.column.toLowerCase()}`))
        .map(column => `column ${column.table}.${column.column}`),
    ];

    if (missing.length > 0) {
      console.log(`${entry.tag}: not applied (missing ${missing.join(", ")}). Stopping so later files are not marked done.`);
      break;
    }

    console.log(`${entry.tag}: applied${dryRun ? " (would record)" : ""}`);
    if (!dryRun) {
      await connection.query("insert into __drizzle_migrations (hash, created_at) values (?, ?)", [entry.hash, entry.when]);
    }
    recordedCount += 1;
  }

  console.log(
    dryRun
      ? `${recordedCount} migration(s) would be recorded. Dry run: nothing written.`
      : `${recordedCount} migration(s) recorded.`
  );
} finally {
  await connection.end();
}
