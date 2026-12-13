/**
 * 固定收支：每月、每周、每天到日子自动记，错过的补上，同一天只记一次。
 * 月底结余：每月 1 号把上个月全部账本的「收入 − 支出」划进选好的一处，负的不划。
 */
import { db } from "./db";
import { todayYmd, isYmd } from "./dates";
import { addEntry, bookByName, getBook, guessCategory, listBooks, normalizeEntry, yuan, type EntryKind } from "./ledger";
import { getFund, getSweep, hasRef, moveMoney, type Fund } from "./funds";


export type RepeatKind = "out" | "in" | "save";
export type Every = "day" | "week" | "month";

db.exec(`
  CREATE TABLE IF NOT EXISTS ledger_repeats (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    kind         TEXT NOT NULL DEFAULT 'out',
    amount_cents INTEGER NOT NULL,
    note         TEXT NOT NULL DEFAULT '',
    category     TEXT NOT NULL DEFAULT '',
    book_id      INTEGER,
    fund_id      INTEGER,                 -- out：从哪付；in：收进哪；save：从哪挪出来（可空）
    to_fund_id   INTEGER,                 -- save：存进哪
    every        TEXT NOT NULL DEFAULT 'month',
    on_day       INTEGER NOT NULL DEFAULT 1,  -- week：1 周一…7 周日；month：几号（大于当月天数就是最后一天）
    start_date   TEXT NOT NULL,
    end_date     TEXT,
    last_done    TEXT,
    active       INTEGER NOT NULL DEFAULT 1,
    by_who       TEXT NOT NULL DEFAULT 'me',
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS ledger_sweeps (
    month    TEXT PRIMARY KEY,
    cents    INTEGER NOT NULL,
    fund_id  INTEGER,
    done_at  TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

export interface Repeat {
  id: number;
  kind: RepeatKind;
  amountCents: number;
  note: string;
  category: string;
  bookId: number | null;
  fundId: number | null;
  toFundId: number | null;
  every: Every;
  onDay: number;
  startDate: string;
  endDate: string | null;
  lastDone: string | null;
  active: boolean;
  byWho: "me" | "ai";
}

const repeatOf = (r: Record<string, unknown>): Repeat => ({
  id: r.id as number,
  kind: r.kind === "in" ? "in" : r.kind === "save" ? "save" : "out",
  amountCents: r.amount_cents as number,
  note: r.note as string,
  category: r.category as string,
  bookId: (r.book_id as number | null) ?? null,
  fundId: (r.fund_id as number | null) ?? null,
  toFundId: (r.to_fund_id as number | null) ?? null,
  every: r.every === "day" ? "day" : r.every === "week" ? "week" : "month",
  onDay: r.on_day as number,
  startDate: r.start_date as string,
  endDate: (r.end_date as string | null) ?? null,
  lastDone: (r.last_done as string | null) ?? null,
  active: !!r.active,
  byWho: r.by_who === "ai" ? "ai" : "me",
});

export function listRepeats(includeStopped = false): Repeat[] {
  return (
    db.prepare(`SELECT * FROM ledger_repeats ${includeStopped ? "" : "WHERE active = 1"} ORDER BY active DESC, id`).all() as Record<string, unknown>[]
  ).map(repeatOf);
}

export function getRepeat(id: number): Repeat | null {
  const r = db.prepare(`SELECT * FROM ledger_repeats WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? repeatOf(r) : null;
}


const DAY = 86400_000;
const toDate = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => ymdOf(new Date(toDate(s).getTime() + n * DAY));
const WEEKDAY = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

export function occursOn(r: Pick<Repeat, "every" | "onDay">, day: string): boolean {
  if (r.every === "day") return true;
  const t = toDate(day);
  if (r.every === "week") return ((t.getUTCDay() + 6) % 7) + 1 === r.onDay;
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return t.getUTCDate() === Math.min(r.onDay, last);
}

export function nextDate(r: Repeat, today = todayYmd()): string | null {
  if (!r.active) return null;
  let d = r.lastDone && r.lastDone >= r.startDate ? addDays(r.lastDone, 1) : r.startDate;
  if (d < today && r.lastDone) d = today; // 错过的会在下一次检查时补上，这里只说往后
  for (let i = 0; i < 400; i++, d = addDays(d, 1)) {
    if (r.endDate && d > r.endDate) return null;
    if (occursOn(r, d)) return d;
  }
  return null;
}

export function everyText(r: Pick<Repeat, "every" | "onDay">): string {
  return r.every === "day" ? "每天" : r.every === "week" ? `每${WEEKDAY[r.onDay] ?? "周一"}` : `每月 ${r.onDay} 号`;
}

const fundName = (id: number | null) => getFund(id)?.name ?? "";

export function describeRepeat(r: Repeat): string {
  const what = r.note || r.category || "（没写是什么）";
  const money = r.kind === "in" ? `+${yuan(r.amountCents)}` : r.kind === "save" ? `存 ${yuan(r.amountCents)}` : `-${yuan(r.amountCents)}`;
  const where =
    r.kind === "save"
      ? `存进「${fundName(r.toFundId) || "?"}」${r.fundId ? `，从「${fundName(r.fundId)}」挪` : ""}${getFund(r.toFundId)?.spentOnSave ? `，同时记支出（${r.category || "其他"}）` : ""}`
      : `${getBook(r.bookId ?? 0)?.name ?? listBooks()[0]?.name ?? ""} · ${r.category || "按备注分"}${r.fundId ? ` · ${r.kind === "in" ? "收进" : "从"}「${fundName(r.fundId)}」` : ""}`;
  const next = nextDate(r);
  return `#${r.id} ${everyText(r)} · ${what} ${money}（${where}）${r.active ? (next ? ` · 下次 ${next}` : " · 已经到期") : " · 停了"}${r.byWho === "ai" ? " · Agent 设的" : ""}`;
}


export interface RepeatInput {
  kind?: unknown;
  amount?: unknown;
  amountCents?: unknown;
  note?: unknown;
  category?: unknown;
  book?: unknown;
  bookId?: unknown;
  fundId?: unknown;
  toFundId?: unknown;
  every?: unknown;
  onDay?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  active?: unknown;
}

const idOrNull = (v: unknown, was: number | null) => (v === undefined ? was : Number(v) > 0 ? Number(v) : null);

export function saveRepeat(input: RepeatInput, id?: number, byWho: "me" | "ai" = "me"): Repeat | string {
  const base = id ? getRepeat(id) : null;
  if (id && !base) return "没有这条固定收支";
  const kind: RepeatKind = input.kind === undefined ? base?.kind ?? "out" : input.kind === "in" ? "in" : input.kind === "save" ? "save" : "out";
  let cents = base?.amountCents ?? 0;
  if (input.amountCents !== undefined) cents = Math.round(Number(input.amountCents));
  else if (input.amount !== undefined) cents = Math.round(Number(String(input.amount).replace(/[¥￥,，\s元]/g, "")) * 100);
  if (!(cents > 0) || cents > 100_000_000_00) return "金额不对";
  const every: Every = input.every === undefined ? base?.every ?? "month" : input.every === "day" ? "day" : input.every === "week" ? "week" : "month";
  let onDay = input.onDay === undefined ? base?.onDay ?? 1 : Math.round(Number(input.onDay));
  if (every === "week" && !(onDay >= 1 && onDay <= 7)) return "每周哪天：1 是周一，7 是周日";
  if (every === "month" && !(onDay >= 1 && onDay <= 31)) return "每月几号：1～31";
  if (every === "day") onDay = 1;
  const note = String(input.note ?? base?.note ?? "").trim().slice(0, 60);
  const bookId =
    input.bookId !== undefined ? idOrNull(input.bookId, null) : input.book !== undefined ? bookByName(String(input.book)).id : base?.bookId ?? listBooks()[0]?.id ?? null;
  if (bookId && !getBook(bookId)) return "这本账本不在了";
  const fundId = idOrNull(input.fundId, base?.fundId ?? null);
  const toFundId = idOrNull(input.toFundId, base?.toFundId ?? null);
  if (fundId && !getFund(fundId)) return "那处手头资金不在了";
  if (kind === "save") {
    if (!toFundId || !getFund(toFundId)) return "存进哪处手头资金？先有这一处（ledger_money set 或账本页「手头资金」里加）";
    if (fundId === toFundId) return "挪出来和存进去是同一处";
  }
  const entryKind: EntryKind = kind === "in" ? "in" : "out";
  const rawCat = String(input.category ?? base?.category ?? "").trim();
  const probe = normalizeEntry({ kind: entryKind, amountCents: cents, category: rawCat, note, bookId: bookId ?? undefined });
  const category = typeof probe === "string" ? rawCat || guessCategory(entryKind, note) : probe.category;
  const today = todayYmd();
  const startDate = isYmd(input.startDate) ? (input.startDate as string) : base?.startDate ?? today;
  const endDate = input.endDate === undefined ? base?.endDate ?? null : isYmd(input.endDate) ? (input.endDate as string) : null;
  const active = input.active === undefined ? base?.active ?? true : !!input.active;
  const lastDone = base && (base.every !== every || base.onDay !== onDay) ? addDays(today, -1) : base?.lastDone ?? null;

  if (id) {
    db.prepare(
      `UPDATE ledger_repeats SET kind=?, amount_cents=?, note=?, category=?, book_id=?, fund_id=?, to_fund_id=?, every=?, on_day=?,
         start_date=?, end_date=?, last_done=?, active=? WHERE id=?`
    ).run(kind, cents, note, category, bookId, fundId, kind === "save" ? toFundId : null, every, onDay, startDate, endDate, lastDone, active ? 1 : 0, id);
    return getRepeat(id)!;
  }
  const r = db
    .prepare(
      `INSERT INTO ledger_repeats (kind, amount_cents, note, category, book_id, fund_id, to_fund_id, every, on_day, start_date, end_date, by_who)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(kind, cents, note, category, bookId, fundId, kind === "save" ? toFundId : null, every, onDay, startDate, endDate, byWho);
  return getRepeat(Number(r.lastInsertRowid))!;
}

export function deleteRepeat(id: number): boolean {
  return db.prepare(`DELETE FROM ledger_repeats WHERE id = ?`).run(id).changes > 0;
}


function runOnce(r: Repeat, day: string): string {
  const ref = `repeat:${r.id}:${day}`;
  const to: Fund | null = r.kind === "save" ? getFund(r.toFundId) : null;
  const book = getBook(r.bookId ?? 0) ?? listBooks()[0];
  if (r.kind === "save" && !to) throw new Error("存进的那处手头资金不在了");
  const tx = db.transaction((): boolean => {
    if (hasRef(ref) || db.prepare(`SELECT 1 FROM ledger_entries WHERE ext_id = ? LIMIT 1`).get(ref)) return false;
    if (r.kind !== "save" || to?.spentOnSave) {
      const e = normalizeEntry({
        kind: r.kind === "in" ? "in" : "out",
        amountCents: r.amountCents,
        category: r.category,
        note: r.note || (to ? `存进${to.name}` : ""),
        bookId: book.id,
        date: day,
        fundId: r.fundId,
      });
      if (typeof e === "string") throw new Error(e);
      addEntry(e, { byWho: r.byWho, source: "repeat", extId: ref });
      if (to) {
        const err = moveMoney(null, to.id, r.amountCents, { reason: "repeat", ref, date: day, note: r.note, byWho: "auto" });
        if (err) throw new Error(err);
      }
    } else if (to) {
      const err = moveMoney(r.fundId, to.id, r.amountCents, { reason: "repeat", ref, date: day, note: r.note, byWho: "auto" });
      if (err) throw new Error(err);
    }
    return true;
  });
  if (!tx()) return "";
  return `${day} ${r.note || r.category} ${r.kind === "in" ? "+" : r.kind === "save" ? "存" : "-"}${yuan(r.amountCents)}`;
}

export function runRepeats(today = todayYmd()): string[] {
  const done: string[] = [];
  for (const r of listRepeats()) {
    let d = r.lastDone && r.lastDone >= r.startDate ? addDays(r.lastDone, 1) : r.startDate;
    let n = 0;
    try {
      for (; d <= today && n < 62; d = addDays(d, 1)) {
        if (r.endDate && d > r.endDate) break;
        if (!occursOn(r, d)) continue;
        const said = runOnce(r, d);
        if (said) done.push(said);
        n++;
      }
      const upTo = d > today ? today : addDays(d, -1);
      if (upTo >= r.startDate) db.prepare(`UPDATE ledger_repeats SET last_done = ? WHERE id = ?`).run(upTo, r.id);
      if (r.endDate && today >= r.endDate) db.prepare(`UPDATE ledger_repeats SET active = 0 WHERE id = ?`).run(r.id);
    } catch (err) {
      console.error(`[ledger] 固定收支 #${r.id} 没记上：`, (err as Error).message);
    }
  }
  return done;
}


const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

export function monthNet(month: string): { inCents: number; outCents: number; net: number } {
  const rows = db
    .prepare(`SELECT kind, COALESCE(SUM(amount_cents), 0) AS s FROM ledger_entries WHERE substr(date, 1, 7) = ? GROUP BY kind`)
    .all(month) as { kind: string; s: number }[];
  const inCents = rows.find((r) => r.kind === "in")?.s ?? 0;
  const outCents = rows.filter((r) => r.kind !== "in").reduce((s, r) => s + r.s, 0);
  return { inCents, outCents, net: inCents - outCents };
}

export function listSweeps(limit = 12): { month: string; cents: number; fundId: number | null; doneAt: string }[] {
  return (
    db.prepare(`SELECT * FROM ledger_sweeps ORDER BY month DESC LIMIT ?`).all(limit) as { month: string; cents: number; fund_id: number | null; done_at: string }[]
  ).map((r) => ({ month: r.month, cents: r.cents, fundId: r.fund_id, doneAt: r.done_at }));
}

export function runSweeps(today = todayYmd()): string[] {
  const s = getSweep();
  if (!s.to || !s.since) return [];
  const done: string[] = [];
  const thisMonth = today.slice(0, 7);
  for (let m = s.since; m < thisMonth; m = nextMonth(m)) {
    if (db.prepare(`SELECT 1 FROM ledger_sweeps WHERE month = ?`).get(m)) continue;
    const { net } = monthNet(m);
    const ref = `sweep:${m}`;
    db.transaction(() => {
      if (db.prepare(`SELECT 1 FROM ledger_sweeps WHERE month = ?`).get(m)) return;
      if (net > 0 && !hasRef(ref)) {
        const err = moveMoney(s.from?.id ?? null, s.to!.id, net, { reason: "sweep", ref, date: `${nextMonth(m)}-01`, note: `${m} 结余`, byWho: "auto" });
        if (err) throw new Error(err);
      }
      db.prepare(`INSERT INTO ledger_sweeps (month, cents, fund_id) VALUES (?, ?, ?)`).run(m, net, s.to!.id);
    })();
    done.push(net > 0 ? `${m} 结余 ${yuan(net)} 划进「${s.to.name}」` : `${m} 没有结余（${yuan(net)}），没划`);
  }
  return done;
}

let timer: NodeJS.Timeout | null = null;

export function tickLedger(): string[] {
  const said = [...runRepeats(), ...runSweeps()];
  if (said.length) console.log(`[ledger] 自动记了：${said.join("；")}`);
  return said;
}

export function startLedgerRepeats(): void {
  if (timer) return;
  setTimeout(() => {
    try {
      tickLedger();
    } catch (err) {
      console.error("[ledger] 自动记账出错：", (err as Error).message);
    }
  }, 20_000);
  timer = setInterval(() => {
    try {
      tickLedger();
    } catch (err) {
      console.error("[ledger] 自动记账出错：", (err as Error).message);
    }
  }, 10 * 60_000);
}
