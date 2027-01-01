import postgres from "postgres";
import { env } from "./env";

// The API's only database connection. Every query issued through it MUST be scoped by
// user_id unless it is engine/webhook code that resolves the owner itself.

type Sql = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { __pingloopSql?: Sql };

function create(): Sql {
  const url = env.databaseUrl;
  const pooled = /:6543\//.test(url) || /pgbouncer=true/.test(url);
  return postgres(url, {
    max: Number(process.env.DB_POOL_MAX ?? 10),
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: !pooled, // transaction poolers cannot use prepared statements
    transform: { undefined: null },
    onnotice: () => {},
    // Server-side guards against runaway queries and leaked transactions. Transaction poolers
    // (pgbouncer/Supavisor) reject startup parameters, so set them per role there instead.
    ...(pooled
      ? {}
      : {
          connection: {
            application_name: process.env.SERVICE_NAME ?? "pingloop",
            statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS ?? 15_000),
            idle_in_transaction_session_timeout: Number(process.env.DB_IDLE_TX_TIMEOUT_MS ?? 30_000),
          },
        }),
  });
}

export function getSql(): Sql {
  if (!globalForDb.__pingloopSql) globalForDb.__pingloopSql = create();
  return globalForDb.__pingloopSql;
}

export const sql = new Proxy((() => {}) as unknown as Sql, {
  apply(_t, _this, args) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (getSql() as any)(...args);
  },
  get(_t, prop) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = getSql() as any;
    const v = s[prop];
    return typeof v === "function" ? v.bind(s) : v;
  },
});

export async function closeSql() {
  if (globalForDb.__pingloopSql) {
    await globalForDb.__pingloopSql.end({ timeout: 5 });
    globalForDb.__pingloopSql = undefined;
  }
}
