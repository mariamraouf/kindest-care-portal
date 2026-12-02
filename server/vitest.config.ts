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
      // A local test mailbox started by test/notify.test.ts
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "2526",
      SMTP_REQUIRE_TLS: "false",
      APP_URL: "https://portal.example.com",
    },
  },
});
