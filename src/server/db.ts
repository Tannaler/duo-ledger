import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { DATA_DIR } from "./config";

/** Node 自带的 SQLite，不用装别的。transaction 可以套着用：最外层 BEGIN IMMEDIATE，里面用 SAVEPOINT */
fs.mkdirSync(DATA_DIR, { recursive: true });
const raw = new DatabaseSync(path.join(DATA_DIR, "ledger.db"));
raw.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");

let depth = 0;

export const db = {
  exec: (sql: string) => raw.exec(sql),
  prepare(sql: string) {
    const st: StatementSync = raw.prepare(sql);
    return {
      run: (...a: unknown[]) => st.run(...(a as never[])),
      get: (...a: unknown[]) => st.get(...(a as never[])) as unknown,
      all: (...a: unknown[]) => st.all(...(a as never[])) as unknown[],
    };
  },
  transaction<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
    return (...a) => {
      const name = `s${depth}`;
      raw.exec(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
      depth++;
      try {
        const r = fn(...a);
        depth--;
        raw.exec(depth === 0 ? "COMMIT" : `RELEASE ${name}`);
        return r;
      } catch (err) {
        if (raw.isTransaction !== false) {
          const d = Math.max(0, Number(name.slice(1)));
          depth = d;
          raw.exec(d === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
        }
        throw err;
      }
    };
  },
};
