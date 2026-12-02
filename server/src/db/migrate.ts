// Applies any pending migrations in ./drizzle. Safe to run on every deploy.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./index.js";
import { ensureDefaultTypes } from "./defaults.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = path.resolve(here, "../../drizzle");

await migrate(db, { migrationsFolder: folder });
const added = await ensureDefaultTypes();
console.log(`Database is up to date.${added ? ` Added ${added} document types from the SOP manual.` : ""}`);
await pool.end();
