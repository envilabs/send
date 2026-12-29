// One connection to Postgres for each request.
import pg from "pg";

export type Row = Record<string, any>;
export interface Db {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  one<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Runs a statement and returns how many rows it changed. */
  exec(sql: string, params?: unknown[]): Promise<number>;
  /** All of it happens, or none of it. */
  together<T>(work: () => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

export async function connect(address: string): Promise<Db> {
  const client = new pg.Client({ connectionString: address, connectionTimeoutMillis: 10_000, statement_timeout: 20_000 });
  let ended = false;
  // A connection that drops while idle must not take the whole program with it.
  client.on("error", () => ended || console.error("the database connection dropped"));
  await client.connect();
  return {
    query: async (sql, params) => (await client.query(sql, params)).rows as any,
    one: async (sql, params) => (await client.query(sql, params)).rows[0] as any,
    exec: async (sql, params) => (await client.query(sql, params)).rowCount ?? 0,
    async together(work) {
      await client.query("BEGIN");
      try {
        const result = await work();
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    },
    end: () => { ended = true; return client.end(); },
  };
}
