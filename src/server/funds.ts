/**
 * 手头资金：钱分几处放、各多少。余额以用户报的数为准，之后记账写了「从哪付」才跟着扣。
 * 每次变动留一行 ledger_fund_moves，改账、删账时先退回去再重算。
 */
import { db } from "./db";
import { todayYmd } from "./dates";


export type FundKind = "fixed" | "free" | "purpose";
export const FUND_KINDS: Record<FundKind, { label: string; icon: string; hint: string }> = {
  fixed: { label: "固定存着的", icon: "🔒", hint: "定期、房租这种不能动的" },
  free: { label: "能自由支配的", icon: "👛", hint: "平时花的、攒下来想用就能用的" },
  purpose: { label: "专门给某样的", icon: "🎀", hint: "比如宠物基金，只花在那上面" },
};

db.exec(`
  CREATE TABLE IF NOT EXISTS ledger_funds (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    kind          TEXT NOT NULL DEFAULT 'free',
    place         TEXT NOT NULL DEFAULT '',     -- 在哪：支付宝、微信、银行卡、现金……
    note          TEXT NOT NULL DEFAULT '',
    balance_cents INTEGER NOT NULL DEFAULT 0,
    spent_on_save INTEGER NOT NULL DEFAULT 0,   -- 存进去的时候就算花销了：之后从里面花不再记支出
    sort          INTEGER NOT NULL DEFAULT 0,
    archived      INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS ledger_fund_moves (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    fund_id       INTEGER NOT NULL,
    delta_cents   INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    reason        TEXT NOT NULL,                -- set 用户报的数 / entry 记账带的 / move 挪 / spend 从里面花 / repeat 固定收支 / sweep 月底结余
    note          TEXT NOT NULL DEFAULT '',
    entry_id      INTEGER,
    ref           TEXT NOT NULL DEFAULT '',     -- 固定收支、月底结余防重复用
    date          TEXT NOT NULL,
    by_who        TEXT NOT NULL DEFAULT 'me',
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ledger_fund_moves_fund ON ledger_fund_moves(fund_id, id);
  CREATE INDEX IF NOT EXISTS ledger_fund_moves_entry ON ledger_fund_moves(entry_id);
  CREATE INDEX IF NOT EXISTS ledger_fund_moves_ref ON ledger_fund_moves(ref);
  CREATE TABLE IF NOT EXISTS ledger_meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

export interface Fund {
  id: number;
  name: string;
  kind: FundKind;
  place: string;
  note: string;
  balanceCents: number;
  spentOnSave: boolean;
  archived: boolean;
  updatedAt: string;
}

export interface FundMove {
  id: number;
  fundId: number;
  deltaCents: number;
  balanceAfter: number;
  reason: string;
  note: string;
  entryId: number | null;
  date: string;
  byWho: "me" | "ai" | "auto";
  createdAt: string;
}

const isKind = (v: unknown): v is FundKind => v === "fixed" || v === "free" || v === "purpose";

const fundOf = (r: Record<string, unknown>): Fund => ({
  id: r.id as number,
  name: r.name as string,
  kind: isKind(r.kind) ? r.kind : "free",
  place: r.place as string,
  note: r.note as string,
  balanceCents: r.balance_cents as number,
  spentOnSave: !!r.spent_on_save,
  archived: !!r.archived,
  updatedAt: r.updated_at as string,
});

const moveOf = (r: Record<string, unknown>): FundMove => ({
  id: r.id as number,
  fundId: r.fund_id as number,
  deltaCents: r.delta_cents as number,
  balanceAfter: r.balance_after as number,
  reason: r.reason as string,
  note: r.note as string,
  entryId: (r.entry_id as number | null) ?? null,
  date: r.date as string,
  byWho: r.by_who === "ai" ? "ai" : r.by_who === "auto" ? "auto" : "me",
  createdAt: r.created_at as string,
});

export function listFunds(includeArchived = false): Fund[] {
  return (
    db.prepare(`SELECT * FROM ledger_funds ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY sort, id`).all() as Record<string, unknown>[]
  ).map(fundOf);
}

export function getFund(id: number | null | undefined): Fund | null {
  if (!id) return null;
  const r = db.prepare(`SELECT * FROM ledger_funds WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? fundOf(r) : null;
}

export function fundByName(name: string | undefined | null): Fund | null {
  const n = String(name ?? "").trim();
  if (!n) return null;
  const all = listFunds();
  return (
    all.find((f) => f.name === n) ??
    all.find((f) => f.name.includes(n) || n.includes(f.name)) ??
    all.filter((f) => f.place && (f.place === n || n.includes(f.place))).sort((a, b) => (a.kind === "free" ? -1 : b.kind === "free" ? 1 : 0))[0] ??
    null
  );
}

export const fundNames = () => listFunds().map((f) => f.name).join("、");

function writeMove(
  fundId: number,
  delta: number,
  reason: string,
  meta: { note?: string; entryId?: number | null; ref?: string; date?: string; byWho?: string } = {}
): FundMove {
  const f = getFund(fundId);
  if (!f) throw new Error("这笔手头资金不在了");
  const after = f.balanceCents + delta;
  db.prepare(`UPDATE ledger_funds SET balance_cents = ?, updated_at = datetime('now') WHERE id = ?`).run(after, fundId);
  const r = db
    .prepare(
      `INSERT INTO ledger_fund_moves (fund_id, delta_cents, balance_after, reason, note, entry_id, ref, date, by_who)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(fundId, delta, after, reason, (meta.note ?? "").slice(0, 200), meta.entryId ?? null, meta.ref ?? "", meta.date ?? todayYmd(), meta.byWho ?? "me");
  return moveOf(db.prepare(`SELECT * FROM ledger_fund_moves WHERE id = ?`).get(Number(r.lastInsertRowid)) as Record<string, unknown>);
}

export function hasRef(ref: string): boolean {
  return !!db.prepare(`SELECT 1 FROM ledger_fund_moves WHERE ref = ? LIMIT 1`).get(ref);
}

export interface FundInput {
  name?: string;
  kind?: unknown;
  place?: string;
  note?: string;
  balanceCents?: number | null;
  spentOnSave?: boolean;
  archived?: boolean;
}

export function saveFund(input: FundInput, id?: number, byWho: "me" | "ai" = "me"): Fund | string {
  const base = id ? getFund(id) : null;
  if (id && !base) return "这笔手头资金不在了";
  const name = String(input.name ?? base?.name ?? "").trim().slice(0, 20);
  if (!name) return "给它起个名字，比如「零花钱」「固定存款」";
  const clash = listFunds(true).find((f) => f.name === name && f.id !== id);
  if (clash) return `已经有一笔叫「${name}」了`;
  const next = {
    kind: isKind(input.kind) ? input.kind : base?.kind ?? "free",
    place: String(input.place ?? base?.place ?? "").trim().slice(0, 20),
    note: String(input.note ?? base?.note ?? "").trim().slice(0, 100),
    spentOnSave: input.spentOnSave === undefined ? base?.spentOnSave ?? false : !!input.spentOnSave,
    archived: input.archived === undefined ? base?.archived ?? false : !!input.archived,
  };
  const want = input.balanceCents == null || !Number.isFinite(Number(input.balanceCents)) ? null : Math.round(Number(input.balanceCents));
  if (want != null && Math.abs(want) > 100_000_000_00) return "金额不对";
  let fid = id;
  db.transaction(() => {
    if (id) {
      db.prepare(`UPDATE ledger_funds SET name = ?, kind = ?, place = ?, note = ?, spent_on_save = ?, archived = ?, updated_at = datetime('now') WHERE id = ?`).run(
        name,
        next.kind,
        next.place,
        next.note,
        next.spentOnSave ? 1 : 0,
        next.archived ? 1 : 0,
        id
      );
    } else {
      const sort = (db.prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM ledger_funds`).get() as { s: number }).s;
      fid = Number(
        db
          .prepare(`INSERT INTO ledger_funds (name, kind, place, note, spent_on_save, sort) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(name, next.kind, next.place, next.note, next.spentOnSave ? 1 : 0, sort).lastInsertRowid
      );
    }
    const cur = getFund(fid)!;
    if (want != null && want !== cur.balanceCents) writeMove(fid!, want - cur.balanceCents, "set", { note: "用户报的数", byWho });
  })();
  return getFund(fid)!;
}

export function deleteFund(id: number): void {
  db.transaction(() => {
    db.prepare(`DELETE FROM ledger_fund_moves WHERE fund_id = ?`).run(id);
    db.prepare(`UPDATE ledger_entries SET fund_id = NULL WHERE fund_id = ?`).run(id);
    // 固定收支里用到它的：存进它的停掉，从它扣的改成不连着哪处
    db.prepare(`UPDATE ledger_repeats SET active = 0 WHERE to_fund_id = ?`).run(id);
    db.prepare(`UPDATE ledger_repeats SET fund_id = NULL WHERE fund_id = ?`).run(id);
    db.prepare(`DELETE FROM ledger_funds WHERE id = ?`).run(id);
    if (getMeta("sweep_to") === String(id)) setSweep(null, null);
    else if (getMeta("sweep_from") === String(id)) setMeta("sweep_from", "");
  })();
}

export function moveMoney(
  fromId: number | null,
  toId: number | null,
  cents: number,
  meta: { note?: string; reason?: string; ref?: string; date?: string; byWho?: string } = {}
): string | null {
  if (!(cents > 0)) return "金额不对";
  if (!fromId && !toId) return "要说从哪挪到哪";
  if (fromId && toId && fromId === toId) return "挪出去和挪进来是同一处";
  if (fromId && !getFund(fromId)) return "挪出去的那处不在了";
  if (toId && !getFund(toId)) return "挪进去的那处不在了";
  const reason = meta.reason ?? "move";
  const from = getFund(fromId);
  const to = getFund(toId);
  db.transaction(() => {
    if (from) writeMove(from.id, -cents, reason, { ...meta, note: meta.note || (to ? `挪到「${to.name}」` : "") });
    if (to) writeMove(to.id, cents, reason, { ...meta, note: meta.note || (from ? `从「${from.name}」挪来` : "") });
  })();
  return null;
}

export function spendFromFund(fundId: number, cents: number, note: string, byWho: "me" | "ai", date = todayYmd()): FundMove | string {
  if (!(cents > 0)) return "金额不对";
  if (!getFund(fundId)) return "这笔手头资金不在了";
  return db.transaction(() => writeMove(fundId, -cents, "spend", { note, byWho, date }))();
}

export function syncEntryFund(entry: { id: number; kind: "out" | "in"; amountCents: number; fundId: number | null; date: string; note: string; byWho: string }): void {
  const old = db.prepare(`SELECT * FROM ledger_fund_moves WHERE entry_id = ? AND reason = 'entry'`).all(entry.id) as Record<string, unknown>[];
  const wantDelta = entry.fundId ? (entry.kind === "in" ? entry.amountCents : -entry.amountCents) : 0;
  if (old.length === 1 && old[0].fund_id === entry.fundId && old[0].delta_cents === wantDelta) return;
  db.transaction(() => {
    for (const m of old) {
      db.prepare(`UPDATE ledger_funds SET balance_cents = balance_cents - ?, updated_at = datetime('now') WHERE id = ?`).run(m.delta_cents, m.fund_id);
      db.prepare(`DELETE FROM ledger_fund_moves WHERE id = ?`).run(m.id);
    }
    if (entry.fundId && getFund(entry.fundId) && wantDelta) {
      writeMove(entry.fundId, wantDelta, "entry", { note: entry.note, entryId: entry.id, date: entry.date, byWho: entry.byWho });
    }
  })();
}

export function dropEntryFund(entryId: number): void {
  const old = db.prepare(`SELECT * FROM ledger_fund_moves WHERE entry_id = ? AND reason = 'entry'`).all(entryId) as Record<string, unknown>[];
  db.transaction(() => {
    for (const m of old) {
      db.prepare(`UPDATE ledger_funds SET balance_cents = balance_cents - ?, updated_at = datetime('now') WHERE id = ?`).run(m.delta_cents, m.fund_id);
      db.prepare(`DELETE FROM ledger_fund_moves WHERE id = ?`).run(m.id);
    }
  })();
}

export function fundMoves(fundId: number, limit = 30): FundMove[] {
  return (
    db.prepare(`SELECT * FROM ledger_fund_moves WHERE fund_id = ? ORDER BY id DESC LIMIT ?`).all(fundId, limit) as Record<string, unknown>[]
  ).map(moveOf);
}

export const MOVE_REASON: Record<string, string> = {
  set: "用户报的数",
  entry: "记账",
  move: "挪",
  spend: "从里面花",
  repeat: "固定收支",
  sweep: "月底结余",
};


export function getMeta(key: string): string | null {
  return (db.prepare(`SELECT value FROM ledger_meta WHERE key = ?`).get(key) as { value: string } | undefined)?.value ?? null;
}
export function setMeta(key: string, value: string): void {
  db.prepare(`INSERT INTO ledger_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export interface SweepSetting {
  to: Fund | null;
  from: Fund | null;
  since: string | null;
}

export function getSweep(): SweepSetting {
  const to = getFund(Number(getMeta("sweep_to")) || null);
  return {
    to: to && !to.archived ? to : null,
    from: getFund(Number(getMeta("sweep_from")) || null),
    since: getMeta("sweep_since"),
  };
}

export function setSweep(toId: number | null, fromId: number | null): string | null {
  if (toId && !getFund(toId)) return "那处手头资金不在了";
  if (fromId && !getFund(fromId)) return "挪出来的那处不在了";
  if (toId && fromId && toId === fromId) return "挪出来和划进去是同一处";
  const was = getMeta("sweep_to");
  setMeta("sweep_to", toId ? String(toId) : "");
  setMeta("sweep_from", fromId ? String(fromId) : "");
  if (toId && !was) setMeta("sweep_since", todayYmd().slice(0, 7));
  if (!toId) setMeta("sweep_since", "");
  return null;
}

export function fundTotals(funds = listFunds()) {
  const by = (k: FundKind) => funds.filter((f) => f.kind === k).reduce((s, f) => s + f.balanceCents, 0);
  return {
    total: funds.reduce((s, f) => s + f.balanceCents, 0),
    fixed: by("fixed"),
    free: by("free"),
    purpose: by("purpose"),
  };
}
