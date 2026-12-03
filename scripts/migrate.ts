import { readFile } from "node:fs/promises";
import { neon } from "@neondatabase/serverless";

try { process.loadEnvFile(".env.local"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");

const sql = neon(url);
const migration = await readFile(new URL("../sql/001_init.sql", import.meta.url), "utf8");
for (const statement of migration.split(/;\s*(?=(?:create|alter|insert|do)\b)/i).map((item) => item.trim()).filter(Boolean)) {
  await sql.query(statement);
}
console.log("Hosts Hub database migration complete");
