/** Build/version info reported by health checks and logs. */
export const VERSION = process.env.APP_VERSION ?? process.env.npm_package_version ?? "dev";
export const COMMIT = process.env.GIT_COMMIT ?? process.env.SOURCE_COMMIT ?? null;
