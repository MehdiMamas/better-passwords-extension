import { defineProject } from "vitest/config";

export default defineProject({
  test: { name: "agent:unit", include: ["test/unit/**/*.test.ts"], testTimeout: 30_000 },
});
