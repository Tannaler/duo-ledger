/** 账本和每一笔。钱一律存「分」（整数），显示时再换成元。 */
import { db } from "./db";
import { todayYmd, isYmd } from "./dates";
import { dropEntryFund, syncEntryFund } from "./funds";


export type EntryKind = "out" | "in";

export const CATEGORIES: Record<EntryKind, { name: string; icon: string }[]> = {
  out: [
    { name: "餐饮", icon: "🍚" },
    { name: "零食饮料", icon: "🧋" },
    { name: "交通", icon: "🚇" },
    { name: "购物", icon: "🛍️" },
    { name: "日用", icon: "🧴" },
    { name: "住房", icon: "🏠" },
    { name: "话费网费", icon: "📱" },
    { name: "娱乐", icon: "🎮" },
    { name: "医疗", icon: "💊" },
    { name: "学习", icon: "📚" },
    { name: "人情", icon: "🎁" },
    { name: "旅行", icon: "✈️" },
    { name: "宠物", icon: "🐱" },
    { name: "美容美发", icon: "💇" },
    { name: "会员订阅", icon: "🔁" },
    { name: "数码", icon: "💻" },
    { name: "其他", icon: "📦" },
  ],
  in: [
    { name: "工资", icon: "💰" },
    { name: "奖金", icon: "🏅" },
    { name: "红包", icon: "🧧" },
    { name: "退款", icon: "↩️" },
    { name: "理财", icon: "📈" },
    { name: "其他", icon: "📦" },
  ],
};

export const CATEGORY_HINTS: Record<EntryKind, Record<string, string>> = {
  out: {
    餐饮: "正餐、外卖、食堂、请自己吃饭",
    零食饮料: "奶茶、咖啡、零食、水果、甜品",
    交通: "地铁、公交、打车、火车机票、加油停车",
    购物: "衣服鞋包、首饰、网购的东西",
    日用: "超市日用品、纸巾洗护、家里小东西",
    住房: "房租、水电燃气、物业",
    话费网费: "手机话费、流量、宽带",
    娱乐: "电影、演出、游戏、跑团、KTV",
    医疗: "看病、药、体检",
    学习: "书、课、考试",
    人情: "给别人的礼物、红包、请客",
    旅行: "酒店民宿、景点门票、出去玩的路费",
    宠物: "猫狗的粮、砂、零食、玩具、看病",
    美容美发: "烫头理发、美甲、按摩、面膜护肤",
    会员订阅: "视频音乐会员、AI 订阅、API 充值",
    数码: "电脑、手机、耳机、配件",
    其他: "实在分不进上面的",
  },
  in: {
    工资: "工资",
    奖金: "奖金、绩效、年终",
    红包: "收到的红包、转账、家里给的钱",
    退款: "退款、退货",
    理财: "利息、基金、理财收益",
    其他: "公积金提取这类分不进上面的",
  },
};

db.exec(`
  CREATE TABLE IF NOT EXISTS ledger_books (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    icon         TEXT NOT NULL DEFAULT '📒',
    budget_cents INTEGER,                 -- 每月预算（只算支出），空 = 不设
    sort         INTEGER NOT NULL DEFAULT 0,
    archived     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS ledger_entries (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id      INTEGER NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'out',   -- out 支出 / in 收入
    amount_cents INTEGER NOT NULL,
    category     TEXT NOT NULL DEFAULT '其他',
    note         TEXT NOT NULL DEFAULT '',
    merchant     TEXT NOT NULL DEFAULT '',
    date         TEXT NOT NULL,                  -- 本地日期 YYYY-MM-DD
    time         TEXT NOT NULL DEFAULT '',       -- HH:MM，可空
    by_who       TEXT NOT NULL DEFAULT 'me',    -- me 用户记的 / ai Agent 记的
    source       TEXT NOT NULL DEFAULT 'manual', -- manual / ai / import / repeat
    created_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ledger_entries_book_date ON ledger_entries(book_id, date);
`);
if (!(db.prepare(`PRAGMA table_info(ledger_entries)`).all() as { name: string }[]).some((c) => c.name === "ext_id")) {
  db.exec(`ALTER TABLE ledger_entries ADD COLUMN ext_id TEXT NOT NULL DEFAULT ''`);
}
db.exec(`CREATE INDEX IF NOT EXISTS ledger_entries_ext ON ledger_entries(ext_id)`);
if (!(db.prepare(`PRAGMA table_info(ledger_entries)`).all() as { name: string }[]).some((c) => c.name === "fund_id")) {
  db.exec(`ALTER TABLE ledger_entries ADD COLUMN fund_id INTEGER`);
}
if (!(db.prepare(`PRAGMA table_info(ledger_books)`).all() as { name: string }[]).some((c) => c.name === "week_budget_cents")) {
  db.exec(`ALTER TABLE ledger_books ADD COLUMN week_budget_cents INTEGER`);
}
if ((db.prepare(`SELECT COUNT(*) AS n FROM ledger_books`).get() as { n: number }).n === 0) {
  db.prepare(`INSERT INTO ledger_books (name, icon, sort) VALUES ('日常', '📒', 0)`).run();
}


export interface Book {
  id: number;
  name: string;
  icon: string;
  budgetCents: number | null;
  weekBudgetCents: number | null;
  archived: boolean;
}

const bookOf = (r: Record<string, unknown>): Book => ({
  id: r.id as number,
  name: r.name as string,
  icon: r.icon as string,
  budgetCents: (r.budget_cents as number | null) ?? null,
  weekBudgetCents: (r.week_budget_cents as number | null) ?? null,
  archived: !!r.archived,
});

export function listBooks(includeArchived = false): Book[] {
  return (
    db
      .prepare(`SELECT * FROM ledger_books ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY sort, id`)
      .all() as Record<string, unknown>[]
  ).map(bookOf);
}

export function getBook(id: number): Book | null {
  const r = db.prepare(`SELECT * FROM ledger_books WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? bookOf(r) : null;
}

export function bookByName(name: string | undefined): Book {
  const books = listBooks();
  const n = (name ?? "").trim();
  return (
    (n &&
      (books.find((b) => b.name === n) ??
        books.find((b) => b.name.includes(n) || n.includes(b.name)) ??
        books.find((b) => [...n].some((ch) => b.name.includes(ch))))) ||
    books[0]
  );
}

export function saveBook(input: Partial<Book> & { name?: string }, id?: number): Book | string {
  const name = String(input.name ?? "").trim().slice(0, 20);
  const base = id ? getBook(id) : null;
  if (id && !base) return "这本账本不在了";
  if (!id && !name) return "给账本起个名字";
  const money = (v: unknown, was: number | null) =>
    v === undefined ? was : v == null || !(Number(v) > 0) ? null : Math.round(Number(v));
  const next = {
    name: name || base!.name,
    icon: String(input.icon ?? base?.icon ?? "📒").slice(0, 8) || "📒",
    budget: money(input.budgetCents, base?.budgetCents ?? null),
    week: money(input.weekBudgetCents, base?.weekBudgetCents ?? null),
    archived: input.archived === undefined ? base?.archived ?? false : !!input.archived,
  };
  if (!id && listBooks(true).some((b) => b.name === next.name)) return `已经有一本叫「${next.name}」了`;
  if (id) {
    db.prepare(`UPDATE ledger_books SET name = ?, icon = ?, budget_cents = ?, week_budget_cents = ?, archived = ? WHERE id = ?`).run(
      next.name,
      next.icon,
      next.budget,
      next.week,
      next.archived ? 1 : 0,
      id
    );
    return getBook(id)!;
  }
  const sort = (db.prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM ledger_books`).get() as { s: number }).s;
  const r = db
    .prepare(`INSERT INTO ledger_books (name, icon, budget_cents, week_budget_cents, sort) VALUES (?, ?, ?, ?, ?)`)
    .run(next.name, next.icon, next.budget, next.week, sort);
  return getBook(Number(r.lastInsertRowid))!;
}

export function deleteBook(id: number): string | null {
  if (listBooks(true).length <= 1) return "至少要留一本账本";
  const tx = db.transaction(() => {
    for (const r of db.prepare(`SELECT id FROM ledger_entries WHERE book_id = ? AND fund_id IS NOT NULL`).all(id) as { id: number }[]) {
      dropEntryFund(r.id);
    }
    db.prepare(`DELETE FROM ledger_entries WHERE book_id = ?`).run(id);
    db.prepare(`DELETE FROM ledger_books WHERE id = ?`).run(id);
  });
  tx();
  return null;
}


export interface Entry {
  id: number;
  bookId: number;
  kind: EntryKind;
  amountCents: number;
  category: string;
  note: string;
  merchant: string;
  date: string;
  time: string;
  byWho: "me" | "ai";
  source: string;
  createdAt: string;
  fundId: number | null;
}

export type NewEntry = Omit<Entry, "id" | "createdAt" | "byWho" | "source" | "fundId"> & { fundId?: number | null };

const entryOf = (r: Record<string, unknown>): Entry => ({
  fundId: (r.fund_id as number | null) ?? null,
  id: r.id as number,
  bookId: r.book_id as number,
  kind: r.kind === "in" ? "in" : "out",
  amountCents: r.amount_cents as number,
  category: r.category as string,
  note: r.note as string,
  merchant: r.merchant as string,
  date: r.date as string,
  time: r.time as string,
  byWho: r.by_who === "ai" ? "ai" : "me",
  source: r.source as string,
  createdAt: r.created_at as string,
});

export function getEntry(id: number): Entry | null {
  const r = db.prepare(`SELECT * FROM ledger_entries WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  return r ? entryOf(r) : null;
}

export function entriesOfMonth(bookId: number, month: string): Entry[] {
  return (
    db
      .prepare(
        `SELECT * FROM ledger_entries WHERE book_id = ? AND substr(date, 1, 7) = ?
          ORDER BY date DESC, time DESC, id DESC`
      )
      .all(bookId, month) as Record<string, unknown>[]
  ).map(entryOf);
}

const CATEGORY_WORDS: Record<EntryKind, [string, RegExp][]> = {
  out: [
    ["宠物", /猫|狗|宠物|猫粮|猫砂|狗粮|兽医|驱虫/i],
    ["美容美发", /烫头|烫发|理发|剪发|染发|美发|美甲|美睫|按摩|面膜|护肤|美容|spa/i],
    ["会员订阅", /Claude|DeepSeek|ChatGPT|OpenAI|Gemini|MiniMax|API|会员|订阅|年费|月费/i],
    ["数码", /电脑|笔记本|手机壳|耳机|键盘|鼠标|显示器|充电器|数据线|平板|iPad|相机|硬盘|U盘/i],
    ["零食饮料", /奶茶|咖啡|饮料|零食|水果|甜品|蛋糕|喜茶|瑞幸|星巴克|蜜雪/],
    ["餐饮", /饭|餐|外卖|面|粉|火锅|烧烤|食堂|美团|饿了么/],
    ["交通", /打车|滴滴|地铁|公交|高铁|火车|机票|油|停车|加油|单车/],
    ["话费网费", /话费|流量|宽带|网费/],
    ["住房", /房租|水电|燃气|物业|租/],
    ["医疗", /药|医|看病|挂号|体检/],
    ["学习", /书|课|学费|考试|文具/],
    ["娱乐", /电影|游戏|KTV|演出|门票|充值/],
    ["人情", /礼物|红包|份子|请客/],
    ["日用", /超市|日用|纸|洗|牙|便利店/],
    ["购物", /衣|鞋|包|淘宝|京东|拼多多|网购|化妆/],
    ["旅行", /酒店|民宿|旅游|旅行|景点/],
  ],
  in: [
    ["工资", /工资|薪/],
    ["奖金", /奖金|绩效|年终/],
    ["红包", /红包|转账|给的钱/],
    ["退款", /退款|退货|返/],
    ["理财", /理财|利息|基金|股/],
  ],
};
export function guessCategory(kind: EntryKind, text: string): string {
  return CATEGORY_WORDS[kind].find(([, re]) => re.test(text))?.[0] ?? "其他";
}

const looseKey = (s: string) => s.replace(/[\s\d.,，、。:：;；!！?？()（）\-—_/·~～]+/g, "").replace(/的/g, "").toLowerCase();

export function categoryFromHistory(kind: EntryKind, note: string, merchant: string): string | null {
  const nk = looseKey(note);
  const mk = looseKey(merchant);
  if (!nk && !mk) return null;
  const rows = db
    .prepare(
      `SELECT category, note, merchant FROM ledger_entries
        WHERE kind = ? AND category != '其他' ORDER BY date DESC, id DESC LIMIT 600`
    )
    .all(kind) as { category: string; note: string; merchant: string }[];
  const names = CATEGORIES[kind].map((c) => c.name);
  const hit =
    (nk && rows.find((r) => looseKey(r.note) === nk)) || (mk && rows.find((r) => r.merchant && looseKey(r.merchant) === mk));
  return hit && names.includes(hit.category) ? hit.category : null;
}

const isHm = (v: unknown): v is string => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);

export function normalizeEntry(
  input: Record<string, unknown>,
  base?: Entry | null
): NewEntry | string {
  const kind: EntryKind = input.kind === undefined ? base?.kind ?? "out" : input.kind === "in" ? "in" : "out";
  let cents = base?.amountCents ?? 0;
  if (input.amountCents !== undefined) cents = Math.round(Number(input.amountCents));
  else if (input.amount !== undefined) cents = Math.round(Number(String(input.amount).replace(/[¥￥,，\s元]/g, "")) * 100);
  if (!(cents > 0) || cents > 100_000_000_00) return "金额不对";
  const names = CATEGORIES[kind].map((c) => c.name);
  const note = String(input.note ?? base?.note ?? "").trim();
  const merchant = String(input.merchant ?? base?.merchant ?? "").trim();
  const rawCat = String(input.category ?? base?.category ?? "").trim();
  const category = names.includes(rawCat)
    ? rawCat
    : (rawCat && names.find((n) => rawCat.includes(n))) ||
      (!rawCat ? categoryFromHistory(kind, note, merchant) : null) ||
      guessCategory(kind, `${rawCat} ${note} ${merchant}`);
  const bookId = Number(input.bookId ?? base?.bookId ?? listBooks()[0]?.id);
  if (!getBook(bookId)) return "这本账本不在了";
  const date = isYmd(input.date) ? (input.date as string) : base?.date ?? todayYmd();
  const time = isHm(input.time) ? (input.time as string) : input.time === "" ? "" : base?.time ?? "";
  const rawFund = input.fundId;
  const fundId = rawFund === undefined ? base?.fundId ?? null : Number(rawFund) > 0 ? Number(rawFund) : null;
  if (fundId && !(db.prepare(`SELECT 1 FROM ledger_funds WHERE id = ?`).get(fundId))) return "那处手头资金不在了";
  return {
    fundId,
    bookId,
    kind,
    amountCents: cents,
    category,
    note: note.slice(0, 200),
    merchant: merchant.slice(0, 60),
    date,
    time,
  };
}

function addEntryRaw(
  e: NewEntry,
  meta: { byWho?: "me" | "ai"; source?: string; extId?: string } = {}
): Entry {
  const r = db
    .prepare(
      `INSERT INTO ledger_entries (book_id, kind, amount_cents, category, note, merchant, date, time, by_who, source, ext_id, fund_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      e.bookId,
      e.kind,
      e.amountCents,
      e.category,
      e.note,
      e.merchant,
      e.date,
      e.time,
      meta.byWho ?? "me",
      meta.source ?? "manual",
      meta.extId ?? "",
      e.fundId ?? null
    );
  const saved = getEntry(Number(r.lastInsertRowid))!;
  if (saved.fundId) syncEntryFund(saved);
  return saved;
}

export function recentSameEntry(e: NewEntry): Entry | null {
  const row = db
    .prepare(
      `SELECT id FROM ledger_entries
        WHERE book_id = ? AND kind = ? AND amount_cents = ? AND date = ? AND created_at >= datetime('now', '-2 hours')
        ORDER BY id DESC LIMIT 1`
    )
    .get(e.bookId, e.kind, e.amountCents, e.date) as { id: number } | undefined;
  return row ? getEntry(row.id) : null;
}

function updateEntryRaw(id: number, e: NewEntry): Entry {
  db.prepare(
    `UPDATE ledger_entries SET book_id = ?, kind = ?, amount_cents = ?, category = ?, note = ?, merchant = ?, date = ?, time = ?, fund_id = ?
      WHERE id = ?`
  ).run(e.bookId, e.kind, e.amountCents, e.category, e.note, e.merchant, e.date, e.time, e.fundId ?? null, id);
  const after = getEntry(id)!;
  syncEntryFund(after);
  return after;
}

function deleteEntryRaw(id: number): boolean {
  dropEntryFund(id);
  return db.prepare(`DELETE FROM ledger_entries WHERE id = ?`).run(id).changes > 0;
}


export interface MonthSummary {
  month: string;
  outCents: number;
  inCents: number;
  byCategory: { category: string; cents: number; count: number }[];
  budgetCents: number | null;
}

export function monthSummary(bookId: number, month: string): MonthSummary {
  const rows = db
    .prepare(
      `SELECT kind, category, SUM(amount_cents) AS cents, COUNT(*) AS count FROM ledger_entries
        WHERE book_id = ? AND substr(date, 1, 7) = ? GROUP BY kind, category`
    )
    .all(bookId, month) as { kind: string; category: string; cents: number; count: number }[];
  const out = rows.filter((r) => r.kind !== "in");
  return {
    month,
    outCents: out.reduce((s, r) => s + r.cents, 0),
    inCents: rows.filter((r) => r.kind === "in").reduce((s, r) => s + r.cents, 0),
    byCategory: out.map(({ category, cents, count }) => ({ category, cents, count })).sort((a, b) => b.cents - a.cents),
    budgetCents: getBook(bookId)?.budgetCents ?? null,
  };
}

export function weekRange(day = todayYmd()): { from: string; to: string } {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const back = (t.getUTCDay() + 6) % 7; // 周一 = 0
  const from = new Date(t.getTime() - back * 86400_000);
  const to = new Date(from.getTime() + 6 * 86400_000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export function weekSummary(bookId: number, day = todayYmd()) {
  const { from, to } = weekRange(day);
  const outCents = (
    db
      .prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS s FROM ledger_entries WHERE book_id = ? AND kind = 'out' AND date >= ? AND date <= ?`)
      .get(bookId, from, to) as { s: number }
  ).s;
  return { from, to, outCents, budgetCents: getBook(bookId)?.weekBudgetCents ?? null };
}

export const yuan = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, "");


export interface EntryQuery {
  bookIds?: number[];
  from?: string;
  to?: string;
  kind?: EntryKind;
  category?: string;
  keyword?: string;
}

export function queryEntries(q: EntryQuery): Entry[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.bookIds?.length) {
    where.push(`book_id IN (${q.bookIds.map(() => "?").join(",")})`);
    args.push(...q.bookIds);
  }
  if (q.from) (where.push("date >= ?"), args.push(q.from));
  if (q.to) (where.push("date <= ?"), args.push(q.to));
  if (q.kind) (where.push("kind = ?"), args.push(q.kind));
  if (q.category) (where.push("category = ?"), args.push(q.category));
  if (q.keyword) {
    for (const w of q.keyword.split(/[\s,，、]+/).filter(Boolean)) {
      where.push("(note LIKE ? OR merchant LIKE ?)");
      args.push(`%${w}%`, `%${w}%`);
    }
  }
  return (
    db
      .prepare(`SELECT * FROM ledger_entries ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY date DESC, time DESC, id DESC`)
      .all(...args) as Record<string, unknown>[]
  ).map(entryOf);
}

export type GroupBy = "month" | "category" | "note" | "book";

export function groupEntries(list: Entry[], by: GroupBy): { key: string; cents: number; count: number }[] {
  const m = new Map<string, { key: string; cents: number; count: number }>();
  for (const e of list) {
    const raw =
      by === "month" ? e.date.slice(0, 7) : by === "category" ? e.category : by === "book" ? getBook(e.bookId)?.name ?? "?" : e.note || e.merchant || e.category;
    const k = by === "note" ? looseKey(raw) || raw : raw;
    const g = m.get(k) ?? { key: raw, cents: 0, count: 0 };
    g.cents += e.amountCents;
    g.count += 1;
    m.set(k, g);
  }
  const rows = [...m.values()];
  return by === "month" ? rows.sort((a, b) => b.key.localeCompare(a.key)) : rows.sort((a, b) => b.cents - a.cents);
}

const ymdAddMonths = (ymd: string, by: number) => {
  const [y, mo, d] = ymd.split("-").map(Number);
  const last = new Date(Date.UTC(y, mo - 1 + by + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, mo - 1 + by, Math.min(d, last)));
  return t.toISOString().slice(0, 10);
};

export function monthPace(bookIds: number[] | undefined, today = todayYmd()) {
  const thisFrom = `${today.slice(0, 7)}-01`;
  const lastTo = ymdAddMonths(today, -1);
  const lastFrom = `${lastTo.slice(0, 7)}-01`;
  const now = queryEntries({ bookIds, from: thisFrom, to: today, kind: "out" });
  const before = queryEntries({ bookIds, from: lastFrom, to: lastTo, kind: "out" });
  const sum = (l: Entry[]) => l.reduce((s, e) => s + e.amountCents, 0);
  const lines: string[] = [];
  const day = Number(today.slice(8));
  lines.push(
    `这个月到今天（${day} 号）花了 ${yuan(sum(now))} 元；上个月到同一天是 ${yuan(sum(before))} 元` +
      (sum(before) ? `（${sum(now) >= sum(before) ? "多" : "少"} ${yuan(Math.abs(sum(now) - sum(before)))}）` : "")
  );
  const often = groupEntries(now, "note").filter((g) => g.count > 1)[0];
  if (often) lines.push(`这个月钱最常花在「${often.key}」：${often.count} 笔，${yuan(often.cents)} 元`);
  const lastByCat = new Map(groupEntries(before, "category").map((g) => [g.key, g.cents]));
  const up = groupEntries(now, "category")
    .map((g) => ({ ...g, diff: g.cents - (lastByCat.get(g.key) ?? 0) }))
    .filter((g) => g.diff > 0 && lastByCat.size > 0)
    .sort((a, b) => b.diff - a.diff)[0];
  if (up) lines.push(`比上个月同期涨得最多的是「${up.key}」：多了 ${yuan(up.diff)} 元（这个月 ${yuan(up.cents)}）`);
  return lines;
}


/** 记账和手头资金的变动要么一起成，要么一起不动 */
export const addEntry = db.transaction(addEntryRaw);
export const updateEntry = db.transaction(updateEntryRaw);
export const deleteEntry = db.transaction(deleteEntryRaw);
