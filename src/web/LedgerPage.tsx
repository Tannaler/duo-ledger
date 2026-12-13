import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BottomSheet, buzz, useToast } from "./ui";
import { FundChips, FundsTab, loadFunds, RepeatsTab, type Fund } from "./LedgerMore";


type Kind = "out" | "in";
interface Book {
  id: number;
  name: string;
  icon: string;
  budgetCents: number | null;
  weekBudgetCents: number | null;
  archived: boolean;
}
interface Week {
  from: string;
  to: string;
  outCents: number;
  budgetCents: number | null;
}
interface Cat {
  name: string;
  icon: string;
}
interface Entry {
  id: number;
  bookId: number;
  kind: Kind;
  amountCents: number;
  category: string;
  note: string;
  merchant: string;
  date: string;
  time: string;
  byWho: "me" | "ai";
  source: string;
  fundId: number | null;
}
interface Summary {
  outCents: number;
  inCents: number;
  byCategory: { category: string; cents: number; count: number }[];
  budgetCents: number | null;
}
interface BillRow {
  date: string;
  time: string;
  kind: Kind;
  amountCents: number;
  note: string;
  merchant: string;
  category: string;
  status: "new" | "have" | "match" | "skip";
  why?: string;
}
interface BillPreview {
  token: string;
  source: string;
  counts: { new: number; match: number; have: number; skip: number };
  rows: BillRow[];
}
interface Draft {
  id?: number;
  bookId: number;
  kind: Kind;
  amount: string;
  category: string;
  note: string;
  merchant: string;
  date: string;
  time: string;
  fundId: number | null;
}

type Tab = "book" | "funds" | "repeats";
const TABS: [Tab, string][] = [
  ["book", "记账"],
  ["funds", "手头资金"],
  ["repeats", "固定收支"],
];

const BOOK_KEY = "duo-ledger.book";
const BOOK_ICONS = ["📒", "🏠", "✈️", "💞", "🎓", "🐾", "🎁", "💼"];
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const yuan = (cents: number) => (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init?.body ? { ...init, headers: { "Content-Type": "application/json" } } : init);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "出错了");
  return data as T;
}

export function LedgerPage() {
  const toast = useToast();
  const [books, setBooks] = useState<Book[]>([]);
  const [cats, setCats] = useState<Record<Kind, Cat[]>>({ out: [], in: [] });
  const [bookId, setBookId] = useState<number | null>(() => {
    try {
      return Number(localStorage.getItem(BOOK_KEY)) || null;
    } catch {
      return null;
    }
  });
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [bookSheet, setBookSheet] = useState<Partial<Book> | null>(null);
  const [ai, setAi] = useState("Agent");
  const [importOpen, setImportOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("book");
  const [week, setWeek] = useState<Week | null>(null);
  const [funds, setFunds] = useState<Fund[]>([]);

  const loadBooks = useCallback(async () => {
    const r = await api<{ books: Book[]; categories: Record<Kind, Cat[]>; ai: string }>("/api/ledger/books");
    setBooks(r.books);
    setCats(r.categories);
    setAi(r.ai);
    return r.books;
  }, []);

  const loadMonth = useCallback(async () => {
    if (bookId == null) return;
    try {
      const r = await api<{ book: Book; entries: Entry[]; summary: Summary; week?: Week }>(`/api/ledger/month?book=${bookId}&month=${month}`);
      setEntries(r.entries);
      setSummary(r.summary);
      setWeek(r.week ?? null);
      if (r.book.id !== bookId) setBookId(r.book.id);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [bookId, month]);

  useEffect(() => {
    loadBooks()
      .then((list) => {
        if (!list.some((b) => b.id === bookId)) setBookId(list[0]?.id ?? null);
      })
      .catch((e) => setErr((e as Error).message));
    // 只在进页面时拉一次账本列表
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 回到「记账」这页时，手头资金和账都重新拿一遍（在另外两页可能刚改过）
  useEffect(() => {
    if (tab !== "book") return;
    loadFunds()
      .then((r) => setFunds(r.funds.filter((f) => !f.archived)))
      .catch(() => {});
  }, [tab]);

  useEffect(() => {
    if (tab !== "book") return;
    void loadMonth();
    try {
      if (bookId != null) localStorage.setItem(BOOK_KEY, String(bookId));
    } catch {
      /* 记不住就下次从第一本开始 */
    }
  }, [loadMonth, bookId, tab]);

  const icon = (kind: Kind, name: string) => cats[kind].find((c) => c.name === name)?.icon ?? "📦";

  const days = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of entries ?? []) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return [...map.entries()];
  }, [entries]);

  const openNew = () => {
    buzz();
    setDraft({ bookId: bookId ?? books[0]?.id ?? 0, kind: "out", amount: "", category: "餐饮", note: "", merchant: "", date: today(), time: "", fundId: null });
  };
  const openEdit = (e: Entry) => {
    buzz();
    setDraft({
      id: e.id,
      bookId: e.bookId,
      kind: e.kind,
      amount: String(e.amountCents / 100),
      category: e.category,
      note: e.note,
      merchant: e.merchant,
      date: e.date,
      time: e.time,
      fundId: e.fundId,
    });
  };

  const save = async () => {
    if (!draft) return;
    const body = JSON.stringify({ ...draft, amount: draft.amount });
    try {
      if (draft.id) await api(`/api/ledger/entries/${draft.id}`, { method: "PUT", body });
      else {
        const r = await api<{ spentFromFund?: string; balanceCents?: number }>("/api/ledger/entries", { method: "POST", body });
        if (r.spentFromFund) toast(`从「${r.spentFromFund}」里扣了，还剩 ¥${yuan(r.balanceCents ?? 0)}，没另记支出`);
      }
      buzz();
      setDraft(null);
      if (draft.bookId !== bookId) setBookId(draft.bookId);
      if (draft.date.slice(0, 7) !== month) setMonth(draft.date.slice(0, 7));
      else void loadMonth();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const remove = async () => {
    if (!draft?.id || !window.confirm("删掉这一笔？")) return;
    try {
      await api(`/api/ledger/entries/${draft.id}`, { method: "DELETE" });
      setDraft(null);
      void loadMonth();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const saveBook = async () => {
    if (!bookSheet) return;
    try {
      const body = JSON.stringify(bookSheet);
      const b = bookSheet.id
        ? await api<Book>(`/api/ledger/books/${bookSheet.id}`, { method: "PUT", body })
        : await api<Book>("/api/ledger/books", { method: "POST", body });
      setBookSheet(null);
      await loadBooks();
      setBookId(b.id);
      void loadMonth();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const removeBook = async () => {
    if (!bookSheet?.id) return;
    if (!window.confirm(`删掉「${bookSheet.name}」？里面记的账会一起删掉，找不回来。`)) return;
    try {
      await api(`/api/ledger/books/${bookSheet.id}`, { method: "DELETE" });
      setBookSheet(null);
      const list = await loadBooks();
      setBookId(list[0]?.id ?? null);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const book = books.find((b) => b.id === bookId);
  const [y, m] = month.split("-").map(Number);
  const budget = summary?.budgetCents ?? null;
  const topCat = summary?.byCategory[0]?.cents ?? 0;

  const weekBudget = week?.budgetCents ?? null;

  const tabs = (
    <header className="cover">
      <h1>
        两个人的<b>小账本</b>
      </h1>
      <span className="seal">合记</span>
      <nav className="cover-tabs">
      {TABS.map(([k, t]) => (
        <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => (buzz(), setTab(k))}>
          {t}
        </button>
      ))}
      </nav>
    </header>
  );

  if (tab !== "book")
    return (
      <div className="ledger-page">
        {tabs}
        {tab === "funds" ? <FundsTab ai={ai} /> : <RepeatsTab ai={ai} books={books} cats={cats} />}
      </div>
    );

  return (
    <div className="ledger-page">
      {tabs}
      <div className="ledger-books">
        {books.map((b) => (
          <button
            key={b.id}
            className={`ui-choice ${b.id === bookId ? "on" : ""}`}
            onClick={() => {
              buzz();
              if (b.id === bookId) setBookSheet({ ...b });
              else setBookId(b.id);
            }}
            title={b.id === bookId ? "再点一下改这本" : undefined}
          >
            {b.icon} {b.name}
          </button>
        ))}
        <button className="ui-choice" onClick={() => (buzz(), setBookSheet({ name: "", icon: "📒", budgetCents: null, weekBudgetCents: null }))}>
          ＋ 新账本
        </button>
      </div>

      <div className="ledger-month">
        <button className="ui-link" onClick={() => (buzz(), setMonth(shiftMonth(month, -1)))} aria-label="上个月">
          ‹
        </button>
        <b>
          {y} 年 {m} 月
        </b>
        <button
          className="ui-link"
          onClick={() => (buzz(), setMonth(shiftMonth(month, 1)))}
          disabled={month >= today().slice(0, 7)}
          aria-label="下个月"
        >
          ›
        </button>
      </div>

      {err && <p className="ui-error">{err}</p>}

      <section className="ui-card ledger-sum">
        <span className="ui-eyebrow">{book ? `${book.icon} ${book.name} · 这个月花了` : "这个月花了"}</span>
        <strong className="ledger-big">¥{yuan(summary?.outCents ?? 0)}</strong>
        <div className="ledger-sub">
          <span>收入 ¥{yuan(summary?.inCents ?? 0)}</span>
          <span>结余 ¥{yuan((summary?.inCents ?? 0) - (summary?.outCents ?? 0))}</span>
        </div>
        {budget != null && (
          <div className="ledger-budget">
            <div className="bar">
              <i
                className={(summary?.outCents ?? 0) > budget ? "over" : ""}
                style={{ width: `${Math.min(100, ((summary?.outCents ?? 0) / budget) * 100)}%` }}
              />
            </div>
            <small>
              预算 ¥{yuan(budget)} ·{" "}
              {(summary?.outCents ?? 0) > budget
                ? `超了 ¥${yuan((summary?.outCents ?? 0) - budget)}`
                : `还剩 ¥${yuan(budget - (summary?.outCents ?? 0))}`}
            </small>
          </div>
        )}
        {weekBudget != null && week && month === today().slice(0, 7) && (
          <div className="ledger-budget">
            <div className="bar">
              <i className={week.outCents > weekBudget ? "over" : ""} style={{ width: `${Math.min(100, (week.outCents / weekBudget) * 100)}%` }} />
            </div>
            <small>
              这周（{Number(week.from.slice(5, 7))}/{Number(week.from.slice(8))}～{Number(week.to.slice(5, 7))}/{Number(week.to.slice(8))}）花了 ¥{yuan(week.outCents)} · 预算 ¥
              {yuan(weekBudget)} · {week.outCents > weekBudget ? `超了 ¥${yuan(week.outCents - weekBudget)}` : `还剩 ¥${yuan(weekBudget - week.outCents)}`}
            </small>
          </div>
        )}
        <button className="ui-btn ledger-add press" onClick={openNew}>
          ＋ 记一笔
        </button>
        <button className="ui-btn ghost ledger-add press" onClick={() => (buzz(), setImportOpen(true))}>
          导入支付宝 / 微信账单
        </button>
      </section>

      {summary && summary.byCategory.length > 0 && (
        <>
          <div className="ui-sec">花在哪</div>
          <div className="ui-list-card ledger-cats">
            {summary.byCategory.map((c) => (
              <div className="ledger-cat" key={c.category}>
                <span className="ic">{icon("out", c.category)}</span>
                <span className="grow">
                  <span className="t">
                    {c.category} <small>{c.count} 笔</small>
                  </span>
                  <span className="bar">
                    <i style={{ width: `${topCat ? Math.max(3, (c.cents / topCat) * 100) : 0}%` }} />
                  </span>
                </span>
                <span className="amt">¥{yuan(c.cents)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="ui-sec">每一笔</div>
      {entries && entries.length === 0 && (
        <p className="ui-hint ledger-empty">这个月还没有记账。点「记一笔」，或者直接跟 {ai} 说「午饭花了 28」。</p>
      )}
      {days.map(([date, list]) => {
        const d = new Date(`${date}T00:00:00`);
        const out = list.filter((e) => e.kind === "out").reduce((s, e) => s + e.amountCents, 0);
        return (
          <div className="ledger-day" key={date}>
            <div className="ledger-day-head">
              <span>
                {d.getMonth() + 1} 月 {d.getDate()} 日 · 周{WEEK[d.getDay()]}
              </span>
              {out > 0 && <span>支出 ¥{yuan(out)}</span>}
            </div>
            <div className="ui-list-card">
              {list.map((e) => (
                <button key={e.id} className="ledger-row press" onClick={() => openEdit(e)}>
                  <span className="ic">{icon(e.kind, e.category)}</span>
                  <span className="grow">
                    <span className="t">
                      {e.note || e.merchant || e.category}
                      {e.source === "repeat" ? (
                        <em className="ledger-his">自动</em>
                      ) : (
                        e.byWho === "ai" && <em className="ledger-his">{ai}记的</em>
                      )}
                    </span>
                    <span className="q">
                      {[e.note || e.merchant ? e.category : "", e.note && e.merchant ? e.merchant : "", e.time, e.fundId ? `${e.kind === "in" ? "进了" : "从"}${funds.find((f) => f.id === e.fundId)?.name ?? "手头资金"}` : ""]
                        .filter(Boolean)
                        .join(" · ") || " "}
                    </span>
                  </span>
                  <span className={`amt ${e.kind}`}>
                    {e.kind === "in" ? "+" : "-"}
                    {yuan(e.amountCents)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        );
      })}

      <BottomSheet open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "改这一笔" : "记一笔"} tall>
        {draft && <EntryForm draft={draft} books={books} cats={cats} funds={funds} onChange={setDraft} />}
        <div className="ui-sheet-actions">
          {draft?.id != null && (
            <button className="ui-btn ghost danger" onClick={() => void remove()}>
              删除
            </button>
          )}
          <button className="ui-btn" onClick={() => void save()} disabled={!(Number(draft?.amount) > 0)}>
            记下
          </button>
        </div>
      </BottomSheet>

      <BottomSheet open={importOpen} onClose={() => setImportOpen(false)} title="导入账单" tall>
        {importOpen && (
          <ImportBill
            books={books}
            bookId={bookId ?? books[0]?.id ?? 0}
            icon={icon}
            onDone={() => {
              setImportOpen(false);
              void loadMonth();
            }}
          />
        )}
      </BottomSheet>

      <BottomSheet open={!!bookSheet} onClose={() => setBookSheet(null)} title={bookSheet?.id ? "改这本账本" : "新账本"}>
        {bookSheet && (
          <div className="ui-form">
            <label className="ui-field">
              <span>名字</span>
              <input
                value={bookSheet.name ?? ""}
                maxLength={20}
                placeholder="比如：旅行、两个人、装修"
                onChange={(e) => setBookSheet({ ...bookSheet, name: e.target.value })}
              />
            </label>
            <div className="ui-field">
              <span>图标</span>
              <div className="ui-chips">
                {BOOK_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    className={`ui-choice ${bookSheet.icon === ic ? "on" : ""}`}
                    onClick={() => setBookSheet({ ...bookSheet, icon: ic })}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>
            <label className="ui-field">
              <span>每月预算（元，只算支出，空着就不设）</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                value={bookSheet.budgetCents != null ? bookSheet.budgetCents / 100 : ""}
                onChange={(e) =>
                  setBookSheet({ ...bookSheet, budgetCents: e.target.value === "" ? null : Math.round(Number(e.target.value) * 100) })
                }
              />
            </label>
            <label className="ui-field">
              <span>每周预算（元，周一到周日，空着就不设）</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                value={bookSheet.weekBudgetCents != null ? bookSheet.weekBudgetCents / 100 : ""}
                onChange={(e) =>
                  setBookSheet({ ...bookSheet, weekBudgetCents: e.target.value === "" ? null : Math.round(Number(e.target.value) * 100) })
                }
              />
            </label>
          </div>
        )}
        <div className="ui-sheet-actions">
          {bookSheet?.id != null && (
            <button className="ui-btn ghost danger" onClick={() => void removeBook()}>
              删掉这本
            </button>
          )}
          <button className="ui-btn" onClick={() => void saveBook()} disabled={!bookSheet?.name?.trim()}>
            存好
          </button>
        </div>
      </BottomSheet>
    </div>
  );
}

const BILL_STATUS: Record<BillRow["status"], string> = {
  new: "要记",
  match: "已手记",
  have: "导过",
  skip: "不记",
};

function ImportBill({
  books,
  bookId,
  icon,
  onDone,
}: {
  books: Book[];
  bookId: number;
  icon: (kind: Kind, name: string) => string;
  onDone: () => void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<BillPreview | null>(null);
  const [target, setTarget] = useState(bookId);
  const [show, setShow] = useState<BillRow["status"]>("new");

  const pick = async (file: File) => {
    setReading(true);
    try {
      const res = await fetch("/api/ledger/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
      });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) return toast(r.error || "这个文件认不出来");
      setPreview(r as BillPreview);
      setShow((r as BillPreview).counts.new ? "new" : "match");
    } catch {
      toast("网络断了一下，再试一次");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const commit = async () => {
    if (!preview) return;
    setSaving(true);
    try {
      const r = await api<{ added: number; filled: number }>("/api/ledger/import/commit", {
        method: "POST",
        body: JSON.stringify({ token: preview.token, bookId: target }),
      });
      buzz();
      toast(`记好了 ${r.added} 笔${r.filled ? `，补了 ${r.filled} 笔手记的商家` : ""}`);
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : "没导进去");
    } finally {
      setSaving(false);
    }
  };

  const rows = preview?.rows.filter((r) => r.status === show) ?? [];
  const todo = (preview?.counts.new ?? 0) + (preview?.counts.match ?? 0);

  return (
    <div className="ui-form">
      <input
        ref={fileRef}
        type="file"
        accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        onChange={(e) => e.target.files?.[0] && void pick(e.target.files[0])}
      />
      <button type="button" className="ledger-shot press" onClick={() => fileRef.current?.click()} disabled={reading}>
        {reading ? "正在读…" : preview ? "换一个文件" : "选账单文件"}
        <small>支付宝、微信的账单里都能申请导出（选「用于个人对账」）。发到邮箱的压缩包先解开，选里面的 csv 或 xlsx</small>
      </button>

      {preview && (
        <>
          <div className="ui-field">
            <span>{preview.source}账单 · 共 {preview.rows.length} 条</span>
            <div className="ui-chips">
              {(["new", "match", "have", "skip"] as const).map((s) => (
                <button key={s} type="button" className={`ui-choice ${show === s ? "on" : ""}`} onClick={() => setShow(s)}>
                  {BILL_STATUS[s]} {preview.counts[s]}
                </button>
              ))}
            </div>
          </div>

          <div className="ui-field">
            <span>记进哪本</span>
            <div className="ui-chips">
              {books
                .filter((b) => !b.archived)
                .map((b) => (
                  <button key={b.id} type="button" className={`ui-choice ${target === b.id ? "on" : ""}`} onClick={() => setTarget(b.id)}>
                    {b.icon} {b.name}
                  </button>
                ))}
            </div>
          </div>

          {show === "match" && rows.length > 0 && <p className="ledger-hint">这些你已经手记过了，导入时不会再记一遍，只补上商家和时间。</p>}
          <div className="ui-list-card">
            {rows.length === 0 && <p className="ledger-hint">这一栏没有。</p>}
            {rows.slice(0, 200).map((r, i) => (
              <div key={i} className="ledger-row">
                <span className="ic">{icon(r.kind, r.category)}</span>
                <span className="grow">
                  <span className="t">{r.note || r.merchant || r.category}</span>
                  <span className="q">{[r.date.slice(5), r.time, r.category, r.note && r.merchant ? r.merchant : "", r.why ?? ""].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`amt ${r.kind}`}>
                  {r.kind === "in" ? "+" : "-"}
                  {yuan(r.amountCents)}
                </span>
              </div>
            ))}
            {rows.length > 200 && <p className="ledger-hint">还有 {rows.length - 200} 条没列出来，导入时都会算上。</p>}
          </div>

          <div className="ui-sheet-actions">
            <button className="ui-btn" onClick={() => void commit()} disabled={saving || todo === 0}>
              {saving ? "正在记…" : preview.counts.new ? `导入 ${preview.counts.new} 笔` : todo ? "只补商家" : "没有要记的"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function EntryForm({
  draft,
  books,
  cats,
  funds,
  onChange,
}: {
  draft: Draft;
  books: Book[];
  cats: Record<Kind, Cat[]>;
  funds: Fund[];
  onChange: (d: Draft) => void;
}) {
  const set = (p: Partial<Draft>) => onChange({ ...draft, ...p });

  return (
    <div className="ui-form">
      <div className="ui-seg ledger-kind">
        {(["out", "in"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className={draft.kind === k ? "on" : ""}
            onClick={() => set({ kind: k, category: cats[k].some((c) => c.name === draft.category) ? draft.category : cats[k][0]?.name ?? "其他" })}
          >
            {k === "out" ? "支出" : "收入"}
          </button>
        ))}
      </div>

      <label className="ui-field ledger-amount">
        <span>多少钱</span>
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          placeholder="0.00"
          value={draft.amount}
          onChange={(e) => set({ amount: e.target.value })}
        />
      </label>

      <div className="ledger-catgrid">
        {cats[draft.kind].map((c) => (
          <button
            key={c.name}
            type="button"
            className={`press ${draft.category === c.name ? "on" : ""}`}
            onClick={() => (buzz(), set({ category: c.name }))}
          >
            <span>{c.icon}</span>
            {c.name}
          </button>
        ))}
      </div>

      <label className="ui-field">
        <span>买了什么</span>
        <input value={draft.note} maxLength={200} placeholder="可以不填" onChange={(e) => set({ note: e.target.value })} />
      </label>
      {draft.merchant && (
        <label className="ui-field">
          <span>商家</span>
          <input value={draft.merchant} maxLength={60} onChange={(e) => set({ merchant: e.target.value })} />
        </label>
      )}
      <label className="ui-field">
        <span>哪天</span>
        <input type="date" value={draft.date} max={today()} onChange={(e) => e.target.value && set({ date: e.target.value })} />
      </label>
      {funds.length > 0 && (
        <FundChips
          label={draft.kind === "in" ? "收进哪处手头资金" : "从哪处手头资金付"}
          funds={funds}
          value={draft.fundId}
          none="不写"
          onChange={(id) => set({ fundId: id })}
        />
      )}
      {draft.kind === "out" && !draft.id && funds.find((f) => f.id === draft.fundId)?.spentOnSave && (
        <p className="ledger-hint">这处是存进去就算花销的：这笔只从它里面扣，不再记一笔支出。</p>
      )}
      {books.length > 1 && (
        <div className="ui-field">
          <span>记到哪本</span>
          <div className="ui-chips">
            {books.map((b) => (
              <button
                key={b.id}
                type="button"
                className={`ui-choice ${draft.bookId === b.id ? "on" : ""}`}
                onClick={() => set({ bookId: b.id })}
              >
                {b.icon} {b.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
