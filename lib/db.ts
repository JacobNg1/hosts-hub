import { neon } from "@neondatabase/serverless";

const url = process.env.DATABASE_URL;

export const sql = url ? neon(url) : null;

export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  if (!sql) throw new Error("DATABASE_URL is not configured");
  return (await sql.query(text, params)) as T[];
}
