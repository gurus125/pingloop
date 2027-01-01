/** Build/version info reported by health checks, metrics and logs. */
declare const __PINGLOOP_VERSION__: string | undefined; // injected by scripts/build-server.mjs
const baked = typeof __PINGLOOP_VERSION__ !== "undefined" ? __PINGLOOP_VERSION__ : undefined;
export const VERSION = process.env.APP_VERSION ?? baked ?? process.env.npm_package_version ?? "dev";
export const COMMIT = process.env.GIT_COMMIT ?? process.env.SOURCE_COMMIT ?? null;
