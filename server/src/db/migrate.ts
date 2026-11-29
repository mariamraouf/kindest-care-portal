// Applies any pending migrations in ./drizzle. Safe to run on every deploy.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, pool } from "./index.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = path.resolve(here, "../../drizzle");

await migrate(db, { migrationsFolder: folder });
console.log("Database is up to date.");
await pool.end();
