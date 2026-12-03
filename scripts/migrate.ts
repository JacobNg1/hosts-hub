import { readFile } from "node:fs/promises";
import { createClient } from "@libsql/client";
import { runMigrations } from "../lib/migrate";

try { process.loadEnvFile(".env.local"); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
const url = process.env.TURSO_DATABASE_URL;
if (!url) throw new Error("TURSO_DATABASE_URL is required");

const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
const migration = await readFile(new URL("../sql/001_init.sql", import.meta.url), "utf8");
await runMigrations(client, migration);
client.close();
console.log("Hosts Hub database migration complete");
