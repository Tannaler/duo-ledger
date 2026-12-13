import express, { Router } from "express";
import {
  addEntry,
  CATEGORIES,
  deleteBook,
  deleteEntry,
  entriesOfMonth,
  getBook,
  getEntry,
  listBooks,
  monthSummary,
  normalizeEntry,
  saveBook,
  updateEntry,
  weekSummary,
} from "./ledger";
import {
  deleteFund,
  FUND_KINDS,
  fundMoves,
  fundTotals,
  getFund,
  getSweep,
  listFunds,
  moveMoney,
  saveFund,
  setSweep,
  spendFromFund,
} from "./funds";
import { deleteRepeat, getRepeat, listRepeats, listSweeps, monthNet, nextDate, saveRepeat, tickLedger, type Repeat } from "./repeat";
import { todayYmd } from "./dates";
import { commitBill, previewBill } from "./import";
import { AI } from "./config";

export const ledgerRouter = Router();

const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}$/.test(v);

ledgerRouter.get("/books", (req, res) => {
  res.json({ books: listBooks(req.query.all === "1"), categories: CATEGORIES, ai: AI });
});

ledgerRouter.post("/books", (req, res) => {
  const b = saveBook(req.body ?? {});
  if (typeof b === "string") return res.status(400).json({ error: b });
  res.status(201).json(b);
});

ledgerRouter.put("/books/:id", (req, res) => {
  const b = saveBook(req.body ?? {}, Number(req.params.id));
  if (typeof b === "string") return res.status(400).json({ error: b });
  res.json(b);
});

ledgerRouter.delete("/books/:id", (req, res) => {
  const err = deleteBook(Number(req.params.id));
  if (err) return res.status(400).json({ error: err });
  res.status(204).end();
});

/** 某本账某个月：每一笔 + 合计。?book=1&month=2026-09 */
ledgerRouter.get("/month", (req, res) => {
  const book = getBook(Number(req.query.book)) ?? listBooks()[0];
  const month = isMonth(req.query.month) ? req.query.month : todayYmd().slice(0, 7);
  res.json({ book, entries: entriesOfMonth(book.id, month), summary: monthSummary(book.id, month), week: weekSummary(book.id) });
});

ledgerRouter.post("/entries", (req, res) => {
  // 「存进去就算花销」的：从里面花只扣它，不另记支出
  const fund = getFund(Number(req.body?.fundId) || null);
  if (fund?.spentOnSave && req.body?.kind !== "in") {
    const cents = Math.round(Number(String(req.body?.amount ?? "").replace(/[¥￥,，\s元]/g, "")) * 100);
    const m = spendFromFund(fund.id, cents, String(req.body?.note ?? "").trim(), "me", /^\d{4}-\d{2}-\d{2}$/.test(req.body?.date) ? req.body.date : todayYmd());
    if (typeof m === "string") return res.status(400).json({ error: m });
    return res.status(201).json({ spentFromFund: fund.name, balanceCents: m.balanceAfter });
  }
  const e = normalizeEntry(req.body ?? {});
  if (typeof e === "string") return res.status(400).json({ error: e });
  res.status(201).json(addEntry(e, { byWho: "me", source: "manual" }));
});

ledgerRouter.put("/entries/:id", (req, res) => {
  const id = Number(req.params.id);
  const base = getEntry(id);
  if (!base) return res.status(404).json({ error: "这一笔不在了" });
  const e = normalizeEntry(req.body ?? {}, base);
  if (typeof e === "string") return res.status(400).json({ error: e });
  res.json(updateEntry(id, e));
});

ledgerRouter.delete("/entries/:id", (req, res) => {
  if (!deleteEntry(Number(req.params.id))) return res.status(404).json({ error: "这一笔不在了" });
  res.status(204).end();
});

ledgerRouter.post("/import/preview", express.raw({ type: "application/octet-stream", limit: "10mb" }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: "没有文件" });
  const r = previewBill(req.body);
  if (typeof r === "string") return res.status(422).json({ error: r });
  res.json(r);
});

ledgerRouter.post("/import/commit", (req, res) => {
  const r = commitBill(String(req.body?.token ?? ""), Number(req.body?.bookId));
  if (typeof r === "string") return res.status(400).json({ error: r });
  res.json(r);
});

/* ------------------------- 手头资金 ------------------------- */

function fundsPayload() {
  const funds = listFunds(true);
  const sweep = getSweep();
  return {
    funds,
    kinds: FUND_KINDS,
    totals: fundTotals(funds.filter((f) => !f.archived)),
    sweep: { toId: sweep.to?.id ?? null, fromId: sweep.from?.id ?? null, since: sweep.since || null },
    sweeps: listSweeps(6),
    thisMonth: monthNet(todayYmd().slice(0, 7)),
  };
}

ledgerRouter.get("/funds", (_req, res) => res.json(fundsPayload()));

ledgerRouter.post("/funds", (req, res) => {
  const f = saveFund(req.body ?? {});
  if (typeof f === "string") return res.status(400).json({ error: f });
  res.status(201).json(f);
});

ledgerRouter.put("/funds/:id", (req, res) => {
  const f = saveFund(req.body ?? {}, Number(req.params.id));
  if (typeof f === "string") return res.status(400).json({ error: f });
  res.json(f);
});

ledgerRouter.delete("/funds/:id", (req, res) => {
  if (!getFund(Number(req.params.id))) return res.status(404).json({ error: "这笔手头资金不在了" });
  deleteFund(Number(req.params.id));
  res.status(204).end();
});

ledgerRouter.get("/funds/:id/moves", (req, res) => res.json({ moves: fundMoves(Number(req.params.id), 40) }));

ledgerRouter.post("/funds/move", (req, res) => {
  const err = moveMoney(Number(req.body?.fromId) || null, Number(req.body?.toId) || null, Math.round(Number(req.body?.amountCents)), {
    note: String(req.body?.note ?? "").slice(0, 100),
    byWho: "me",
  });
  if (err) return res.status(400).json({ error: err });
  res.json(fundsPayload());
});

ledgerRouter.put("/sweep", (req, res) => {
  const err = setSweep(Number(req.body?.toId) || null, Number(req.body?.fromId) || null);
  if (err) return res.status(400).json({ error: err });
  res.json(fundsPayload());
});

/* ------------------------- 固定收支 ------------------------- */

const repeatOut = (r: Repeat) => ({ ...r, next: nextDate(r) });

ledgerRouter.get("/repeats", (_req, res) => res.json({ repeats: listRepeats(true).map(repeatOut) }));

ledgerRouter.post("/repeats", (req, res) => {
  const r = saveRepeat(req.body ?? {});
  if (typeof r === "string") return res.status(400).json({ error: r });
  const ran = tickLedger();
  res.status(201).json({ repeat: repeatOut(getRepeat(r.id)!), ran });
});

ledgerRouter.put("/repeats/:id", (req, res) => {
  const r = saveRepeat(req.body ?? {}, Number(req.params.id));
  if (typeof r === "string") return res.status(400).json({ error: r });
  const ran = tickLedger();
  res.json({ repeat: repeatOut(getRepeat(r.id)!), ran });
});

ledgerRouter.delete("/repeats/:id", (req, res) => {
  if (!deleteRepeat(Number(req.params.id))) return res.status(404).json({ error: "没有这一条" });
  res.status(204).end();
});
