import { defineConfig } from "vitest/config";
import path from "path";

// Separate from the CI suite: the comparison is research, run on demand.
export default defineConfig({
  test: { environment: "node", include: ["eval/customer-request/**/*.eval.ts"], globals: true },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../../src"),
      "server-only": path.resolve(__dirname, "../../src/__tests__/server-only-stub.ts"),
    },
  },
});
