import { AI, ME } from "./config";
import { def, type Tool } from "./tool";
import {
  addEntry,
  bookByName,
  CATEGORIES,
  CATEGORY_HINTS,
  deleteEntry,
  getBook,
  getEntry,
  groupEntries,
  listBooks,
  monthPace,
  monthSummary,
  normalizeEntry,
  queryEntries,
  recentSameEntry,
  updateEntry,
  weekSummary,
  yuan,
  type Entry,
  type EntryKind,
  type GroupBy,
} from "./ledger";
import { todayYmd, isYmd } from "./dates";
import { fundByName, fundNames, getFund, spendFromFund, type Fund } from "./funds";
import { buildLedgerMoreTools, fundsLine } from "./moreTools";



const bookNames = () => listBooks().map((b) => b.name).join("、");
const hints = (k: EntryKind) =>
  CATEGORIES[k].map((c) => `${c.name}（${CATEGORY_HINTS[k][c.name] ?? ""}）`).join("；");

const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}$/.test(v);
const monthEnd = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
};

function line(e: Entry, showBook: boolean): string {
  const b = showBook ? `${getBook(e.bookId)?.name ?? "?"}·` : "";
  return (
    `#${e.id} ${e.date} ${b}${e.category} ${e.kind === "in" ? "+" : "-"}${yuan(e.amountCents)}` +
    `${e.note ? ` ${e.note}` : ""}${e.merchant && e.merchant !== e.note ? `（${e.merchant}）` : ""}` +
    `${e.fundId ? ` · ${e.kind === "in" ? "进了" : "从"}${getFund(e.fundId)?.name ?? "?"}` : ""}` +
    `${e.source === "repeat" ? " · 自动" : e.byWho === "ai" ? ` · ${AI}记的` : ""}`
  );
}

function fundArg(v: unknown): Fund | null | string {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const f = fundByName(String(v));
  return f ?? `没有叫「${String(v).trim()}」的手头资金。现在有：${fundNames() || "（还没有，用户说了钱在哪再用 ledger_money set 记）"}`;
}

function weekLine(bookId: number, name: string): string {
  const w = weekSummary(bookId);
  if (!w.budgetCents) return "";
  return `「${name}」这周（${w.from.slice(5)}～${w.to.slice(5)}）预算 ${yuan(w.budgetCents)} 元，花了 ${yuan(w.outCents)}，${w.outCents > w.budgetCents ? `超了 ${yuan(w.outCents - w.budgetCents)}` : `还剩 ${yuan(w.budgetCents - w.outCents)}`}`;
}

export function buildLedgerTools(): Tool[] {
  return [
    {
      definition: def(
        "ledger_add",
        `在${ME}的账本里记一笔。听到花了什么钱、收到什么钱，要帮着记的时候用。` +
          "金额写数字（元）。没说记哪本就不用填 book。分类拿不准可以不填：以前同样的东西分在哪，这次就分哪。",
        {
          amount: { type: "number", description: "金额，元" },
          kind: { type: "string", enum: ["out", "in"], description: "out 花出去的（默认）/ in 收进来的" },
          category: {
            type: "string",
            description: `分类（可选）。支出：${hints("out")}。收入：${hints("in")}`,
          },
          note: { type: "string", description: "买了什么 / 为什么，几个字" },
          merchant: { type: "string", description: "在哪家买的（可选）" },
          book: { type: "string", description: `记到哪本账本（可选）。现在有：${bookNames() || "日常"}` },
          date: { type: "string", description: "哪天，YYYY-MM-DD。不填就是今天" },
          from: {
            type: "string",
            description:
              "从哪处手头资金付的（收入就是收进哪处），明说了才填，比如「支付宝」「宠物基金」；填了会从那处扣（收入是加）。没说就不填，余额不动",
          },
          again: {
            type: "boolean",
            description: "两小时内已经记过一笔同金额的、而确实又花了一笔一样的，才填 true",
          },
        },
        ["amount"]
      ),
      handler: (a) => {
        const book = bookByName(a.book ? String(a.book) : undefined);
        const fund = fundArg(a.from);
        if (typeof fund === "string") return fund;
        if (fund?.spentOnSave && a.kind !== "in") {
          const cents = Math.round(Number(String(a.amount).replace(/[¥￥,，\s元]/g, "")) * 100);
          const date = isYmd(a.date) ? (a.date as string) : todayYmd();
          const m = spendFromFund(fund.id, cents, String(a.note ?? "").trim(), "ai", date);
          if (typeof m === "string") return m;
          return (
            `记好了：从「${fund.name}」里扣了 ${yuan(cents)} 元${a.note ? `（${a.note}）` : ""}，还剩 ${yuan(m.balanceAfter)} 元。` +
            "存进去的时候已经算过花销，这笔没有另记支出。"
          );
        }
        const e = normalizeEntry({ ...a, bookId: book.id, fundId: fund?.id ?? null });
        if (typeof e === "string") return e;
        const same = a.again === true ? null : recentSameEntry(e);
        if (same) {
          return (
            `没有再记：这笔刚才已经记过了（#${same.id}：${same.date} ${same.category} ${yuan(same.amountCents)} 元` +
            `${same.note ? ` · ${same.note}` : ""}）。要是真的又花了一笔一样的，再带上 again: true 记。`
          );
        }
        const saved = addEntry(e, { byWho: "ai", source: "ai" });
        const s = monthSummary(book.id, saved.date.slice(0, 7));
        return (
          `记好了（#${saved.id}）：${book.name} · ${saved.date} · ${saved.category} ${saved.kind === "in" ? "+" : "-"}${yuan(saved.amountCents)} 元` +
          `${saved.note ? ` · ${saved.note}` : ""}` +
          (fund ? `，${saved.kind === "in" ? "收进" : "从"}「${fund.name}」（现在 ${yuan(getFund(fund.id)!.balanceCents)} 元）` : "") +
          `。这本这个月一共花了 ${yuan(s.outCents)} 元` +
          (s.budgetCents ? `，预算 ${yuan(s.budgetCents)} 元` : "") +
          "。" +
          (weekLine(book.id, book.name) ? `${weekLine(book.id, book.name)}。` : "") +
          "分错了用 ledger_change 改。"
        );
      },
    },
    {
      definition: def(
        "ledger_look",
        `翻${ME}的账本，所有账本里的每一笔都看得见。条件随便组合：哪本（不填是全部）、哪个月或哪段日子、哪类、备注或商家里带什么字、收入还是支出；` +
          "可以按 月 / 类 / 备注 / 账本 汇总，可以按最贵排。" +
          "什么都不填＝这个月：一共多少、花在哪几类、跟上个月同一天比、钱最常花在哪、哪类涨得最多、各本月/周预算、手头资金一共多少、最近几笔。" +
          "看每处钱有多少用 ledger_money；固定收支用 ledger_repeat。" +
          "比如「猫这三个月花了多少」：keyword 猫、from 三个月前、group_by month。",
        {
          book: { type: "string", description: `哪本（可选，不填＝全部）。现在有：${bookNames() || "日常"}` },
          month: { type: "string", description: "哪个月，YYYY-MM（和 from/to 二选一；都不填就是这个月）" },
          from: { type: "string", description: "从哪天起，YYYY-MM-DD" },
          to: { type: "string", description: "到哪天，YYYY-MM-DD（不填＝今天）" },
          kind: { type: "string", enum: ["out", "in", "all"], description: "支出 / 收入 / 都要（默认都要）" },
          category: { type: "string", description: "只看哪一类" },
          keyword: { type: "string", description: "备注或商家里带的字，空格隔开＝都要有" },
          group_by: { type: "string", enum: ["month", "category", "note", "book"], description: "按什么汇总（可选）" },
          sort: { type: "string", enum: ["new", "big"], description: "一笔笔按 最近 / 最贵 排（默认最近）" },
          list: { type: "number", description: "列出几笔（默认 10，最多 80，0＝不列）" },
        }
      ),
      handler: (a) => {
        const book = a.book ? bookByName(String(a.book)) : null;
        const bookIds = book ? [book.id] : undefined;
        const today = todayYmd();
        const ranged = isYmd(a.from) || isYmd(a.to);
        const month = isMonth(a.month) ? a.month : ranged ? "" : today.slice(0, 7);
        const from = month ? `${month}-01` : isYmd(a.from) ? (a.from as string) : undefined;
        const to = month ? monthEnd(month) : isYmd(a.to) ? (a.to as string) : today;
        const kind = a.kind === "out" || a.kind === "in" ? (a.kind as EntryKind) : undefined;
        const category = a.category ? String(a.category).trim() : undefined;
        const keyword = a.keyword ? String(a.keyword).trim() : undefined;
        const list = queryEntries({ bookIds, from, to, kind, category, keyword });
        const scope =
          `${book ? book.name : "全部账本"} · ${month || `${from ?? "最早"} 到 ${to}`}` +
          `${category ? ` · ${category}` : ""}${keyword ? ` · 带「${keyword}」` : ""}${kind ? ` · 只看${kind === "out" ? "支出" : "收入"}` : ""}`;
        if (!list.length) return `${scope}：一笔都没有。`;
        const outs = list.filter((e) => e.kind === "out");
        const ins = list.filter((e) => e.kind === "in");
        const sum = (l: Entry[]) => yuan(l.reduce((s, e) => s + e.amountCents, 0));
        const lines = [`${scope}：${list.length} 笔，支出 ${sum(outs)} 元，收入 ${sum(ins)} 元。`];

        const plainThisMonth = month === today.slice(0, 7) && !category && !keyword && !kind;
        if (plainThisMonth) {
          lines.push(...monthPace(bookIds, today));
          for (const b of book ? [book] : listBooks()) {
            if (!b.budgetCents) continue;
            const s = monthSummary(b.id, month);
            lines.push(`「${b.name}」预算 ${yuan(b.budgetCents)} 元，花了 ${yuan(s.outCents)}，${s.outCents > b.budgetCents ? `超了 ${yuan(s.outCents - b.budgetCents)}` : `还剩 ${yuan(b.budgetCents - s.outCents)}`}`);
          }
          for (const b of book ? [book] : listBooks()) {
            const w = weekLine(b.id, b.name);
            if (w) lines.push(w);
          }
          const f = fundsLine();
          if (f) lines.push(f);
        }

        const by: GroupBy | null = ["month", "category", "note", "book"].includes(String(a.group_by))
          ? (a.group_by as GroupBy)
          : category || keyword
            ? null
            : "category";
        if (by) {
          const label = { month: "按月", category: "按类", note: "按备注", book: "按账本" }[by];
          const groups = groupEntries(outs.length ? outs : ins, by).slice(0, 15);
          lines.push(`${label}（${outs.length ? "支出" : "收入"}）：` + groups.map((g) => `${g.key} ${yuan(g.cents)}（${g.count} 笔）`).join("、"));
        }

        const n = a.list === undefined ? 10 : Math.max(0, Math.min(80, Math.round(Number(a.list)) || 0));
        if (n > 0) {
          const pool = a.sort === "big" && !kind && outs.length ? outs : list;
          const sorted = a.sort === "big" ? [...pool].sort((x, y) => y.amountCents - x.amountCents) : pool;
          lines.push(`${a.sort === "big" ? (pool === outs ? "花得最多的" : "最大的") : "最近的"} ${Math.min(n, pool.length)} 笔：`);
          lines.push(...sorted.slice(0, n).map((e) => line(e, !book)));
          if (pool.length > n) lines.push(`（还有 ${pool.length - n} 笔没列，要看再加大 list 或者缩小条件）`);
        }
        return lines.join("\n");
      },
    },
    {
      definition: def(
        "ledger_change",
        "改账本里的一笔：分类分错了、金额日子记错了、收入记成支出了、记错本了。只填要改的。id 从 ledger_add 的回执或 ledger_look 里看。",
        {
          id: { type: "number", description: "那一笔的 #编号" },
          amount: { type: "number", description: "金额，元" },
          kind: { type: "string", enum: ["out", "in"], description: "支出 / 收入" },
          category: { type: "string", description: "分类" },
          note: { type: "string", description: "备注" },
          merchant: { type: "string", description: "商家" },
          date: { type: "string", description: "哪天，YYYY-MM-DD" },
          book: { type: "string", description: `挪到哪本。现在有：${bookNames() || "日常"}` },
          from: { type: "string", description: "改成从哪处手头资金付的；填「无」＝不连着哪处（余额会跟着退回去）" },
        },
        ["id"]
      ),
      handler: (a) => {
        const base = getEntry(Number(a.id));
        if (!base) return "没有这一笔";
        const patch: Record<string, unknown> = { ...a };
        delete patch.id;
        delete patch.book;
        delete patch.from;
        if (a.book) patch.bookId = bookByName(String(a.book)).id;
        if (a.from !== undefined) {
          if (/^(无|没有|不|none|null)$/i.test(String(a.from).trim()) || String(a.from).trim() === "") patch.fundId = null;
          else {
            const f = fundArg(a.from);
            if (typeof f === "string") return f;
            patch.fundId = f?.id ?? null;
          }
        }
        if (a.kind && a.kind !== base.kind && !a.category) patch.category = "";
        const e = normalizeEntry(patch, base);
        if (typeof e === "string") return e;
        const after = updateEntry(base.id, e);
        return `改好了：${line(base, true)}\n→ ${line(after, true)}`;
      },
    },
    {
      definition: def(
        "ledger_remove",
        "删掉账本里记错的一笔（记错了、那笔不算）。只是分类或金额错了用 ledger_change 改就行。id 从 ledger_add 的回执或 ledger_look 里看。",
        { id: { type: "number", description: "那一笔的 #编号" } },
        ["id"]
      ),
      handler: (a) => {
        const e = getEntry(Number(a.id));
        if (!e) return "没有这一笔";
        if (e.source === "repeat") {
          deleteEntry(e.id);
          return `删掉了 #${e.id}（${e.date} ${e.category} ${yuan(e.amountCents)} 元）。这笔是固定收支自动记的；以后不想要了用 ledger_repeat stop。`;
        }
        deleteEntry(e.id);
        return `删掉了 #${e.id}（${e.date} ${e.category} ${yuan(e.amountCents)} 元）。`;
      },
    },
    ...buildLedgerMoreTools(),
  ];
}
