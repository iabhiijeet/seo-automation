import { defineConfig } from "vitest/config";
import base from "./vitest.config";

// Separate config for the heavy queue load test (not part of `npm test`).
export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ["src/**/*.load.ts"],
  },
});
