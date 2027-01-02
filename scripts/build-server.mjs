// Bundle the API, worker, migration runner and admin CLI into dist-server/ with esbuild.
// Packages that load files from their own directory at runtime stay external and are
// installed (exact lockfile versions) into a tiny production node_modules.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync } from "node:fs";

const root = JSON.parse(readFileSync("package.json", "utf8"));
const EXTERNAL = ["bullmq", "pino"]; // bullmq reads its Lua scripts from disk; pino may spawn workers
const out = "dist-server";
rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/dist`, { recursive: true });

await build({
  entryPoints: {
    index: "server/src/index.ts",
    worker: "server/src/worker.ts",
    migrate: "server/src/migrate.ts",
    admin: "server/src/admin.ts",
  },
  outdir: `${out}/dist`,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  sourcemap: true,
  minify: false,
  legalComments: "none",
  external: EXTERNAL,
  define: { __PINGLOOP_VERSION__: JSON.stringify(root.version) },
  logLevel: "error",
});

cpSync("server/migrations", `${out}/migrations`, { recursive: true });

const deps = Object.fromEntries(EXTERNAL.map((name) => [name, JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version]));
writeFileSync(
  `${out}/package.json`,
  JSON.stringify(
    {
      name: "pingloop-server",
      version: root.version,
      private: true,
      scripts: {
        start: "node --enable-source-maps dist/index.js",
        worker: "node --enable-source-maps dist/worker.js",
        migrate: "node dist/migrate.js",
        admin: "node dist/admin.js",
      },
      dependencies: deps,
    },
    null,
    2,
  ),
);
console.log(`Built ${out}/ (externals: ${Object.entries(deps).map(([n, v]) => `${n}@${v}`).join(", ")})`);
