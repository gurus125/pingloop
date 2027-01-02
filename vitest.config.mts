import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@server": path.resolve(import.meta.dirname, "server/src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@/": path.resolve(import.meta.dirname, "src") + "/",
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    setupFiles: ["tests/setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
    coverage: {
      provider: "v8",
      include: ["server/src/**", "shared/**"],
      exclude: ["server/src/index.ts", "server/src/worker.ts", "server/src/admin.ts"], // process entrypoints (exercised by e2e)
      reporter: ["text-summary", "html"],
      // Ratchet: raise these as coverage improves; CI fails if they drop.
      thresholds: { statements: 75, branches: 62, functions: 78, lines: 80 },
    },
  },
});
