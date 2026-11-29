// Fresh test database with the example data before the API tests run.
import { execSync } from "node:child_process";
export default function setup() {
  const env = { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://postgres@localhost:5432/kcs_test", RUN_JOBS: "false", NODE_ENV: "test" };
  execSync("npx tsx src/db/migrate.ts", { env, stdio: "inherit" });
  execSync("npx tsx src/seed.ts", { env, stdio: "ignore" });
}
