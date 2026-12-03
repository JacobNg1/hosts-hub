import type { Client } from "@libsql/client";

export function splitStatements(source: string): string[] {
  return source.split(";").map((statement) => statement.trim()).filter(Boolean);
}

export async function runMigrations(client: Client, source: string): Promise<void> {
  await client.batch(splitStatements(source), "write");
  const columns = await client.execute("PRAGMA table_info(branches)");
  if (!columns.rows.some((row) => row.name === "base_main_version")) {
    await client.execute("alter table branches add column base_main_version integer not null default 0");
  }
}
