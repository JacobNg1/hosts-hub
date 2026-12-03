import { createClient, type Client, type InValue } from "@libsql/client";

const globalForDb = globalThis as typeof globalThis & { __hostsHubDb?: Client | null };
const url = process.env.TURSO_DATABASE_URL;

export const sql: Client | null = globalForDb.__hostsHubDb ??= url
  ? createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN, intMode: "number" })
  : null;

export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (!sql) throw new Error("TURSO_DATABASE_URL is not configured");
  const result = await sql.execute({ sql: text, args: params as InValue[] });
  return result.rows as unknown as T[];
}
