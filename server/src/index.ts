import { createApp } from "./app.js";
import { env } from "./env.js";
import { startScheduler } from "./jobs/scheduler.js";

const app = createApp();
app.listen(env.PORT, () => {
  console.log(`${env.AGENCY_NAME} portal API on http://localhost:${env.PORT}`);
  if (env.RUN_JOBS) startScheduler();
});
