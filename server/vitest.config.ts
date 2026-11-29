import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/setup.ts"],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://postgres@localhost:5432/kcs_test",
      JWT_SECRET: "test-secret-test-secret-test-secret-123",
      INBOUND_EMAIL_SECRET: "inbound-test-secret",
      RUN_JOBS: "false",
      NODE_ENV: "test",
    },
  },
});
