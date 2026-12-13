/** 导入支付宝 / 微信导出的账单：先预览，再写入。手记过的同一笔只补商家和时间。 */
import crypto from "node:crypto";
import zlib from "node:zlib";
import { db } from "./db";
import {
  addEntry,
  CATEGORIES,
  categoryFromHistory,
  getBook,
  guessCategory,
  yuan,
  type EntryKind,
} from "./ledger";


export interface BillRow {
  extId: string;
  date: string;
  time: string;
  kind: EntryKind;
  amountCents: number;
  note: string;
  merchant: string;
  category: string;
  status: "new" | "have" | "match" | "skip";
  why?: string;
  matchId?: number;
}


function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("不是完整的 xlsx 文件");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(dataStart, dataStart + csize);
    if (/\.xml$/.test(name)) out.set(name, method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const xmlText = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");

const colIndex = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

function readXlsx(buf: Buffer): string[][] {
  const files = unzip(buf);
  const shared = [...(files.get("xl/sharedStrings.xml")?.toString("utf8") ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    xmlText(m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, ""))
  );
  const sheetName = [...files.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()[0];
  if (!sheetName) throw new Error("xlsx 里没有表");
  const xml = files.get(sheetName)!.toString("utf8");
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = [];
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const t = /t="(\w+)"/.exec(attrs)?.[1];
      const body = cm[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
      const val = t === "s" ? shared[Number(v)] ?? "" : t === "inlineStr" ? xmlText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "") : xmlText(v);
      row[ref ? colIndex(ref) : row.length] = val;
    }
    rows.push(Array.from(row, (c) => c ?? ""));
  }
  return rows;
}

function decodeCsv(buf: Buffer): string {
  const utf8 = buf.toString("utf8").replace(/^﻿/, "");
  if (!utf8.includes("�") && /交易/.test(utf8)) return utf8;
  try {
    return new TextDecoder("gb18030").decode(buf);
  } catch {
    return utf8;
  }
}

function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') (cell += '"', i++);
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") (row.push(cell.trim()), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) (row.push(cell.trim()), rows.push(row));
  return rows;
}


const ALIPAY_CATS: [RegExp, string][] = [
  [/宠物/, "宠物"],
  [/美容|美发/, "美容美发"],
  [/数码|电器/, "数码"],
  [/餐饮|美食/, "餐饮"],
  [/交通|出行|爱车|养车/, "交通"],
  [/日用|百货|超市/, "日用"],
  [/服饰|装扮|服装|运动户外/, "购物"],
  [/住房|物业|房租|生活缴费/, "住房"],
  [/充值缴费|通讯/, "话费网费"],
  [/文化|休闲|娱乐/, "娱乐"],
  [/医疗|健康/, "医疗"],
  [/教育|培训/, "学习"],
  [/酒店|旅游|旅行/, "旅行"],
  [/亲友代付|转账红包|人情/, "人情"],
];

const parseYuan = (s: string) => Math.round(Number(String(s).replace(/[¥￥,，\s元]/g, "")) * 100);

function parseWhen(s: string): { date: string; time: string } | null {
  const t = s.trim();
  if (/^\d+(\.\d+)?$/.test(t) && Number(t) > 30000) {
    const ms = Math.round((Number(t) - 25569) * 86400_000);
    const d = new Date(ms);
    return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
  }
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]+(\d{1,2}):(\d{2}))?/.exec(t);
  if (!m) return null;
  const p = (v: string) => v.padStart(2, "0");
  return { date: `${m[1]}-${p(m[2])}-${p(m[3])}`, time: m[4] ? `${p(m[4])}:${m[5]}` : "" };
}

export function parseBill(buf: Buffer): { source: "支付宝" | "微信"; rows: BillRow[] } | string {
  let table: string[][];
  try {
    table = buf.subarray(0, 2).toString("latin1") === "PK" ? readXlsx(buf) : readCsv(decodeCsv(buf));
  } catch (err) {
    return `读不了这个文件：${(err as Error).message}`;
  }
  const headAt = table.findIndex((r) => r.some((c) => /^交易(创建)?时间$/.test(c)) && r.some((c) => c === "收/支"));
  if (headAt < 0) return "没认出来：要支付宝或微信导出的账单文件（里面有「交易时间」「收/支」这几列）";
  const head = table[headAt].map((c) => c.trim());
  const flat = table.slice(0, headAt).flat().join(" ");
  const source: "支付宝" | "微信" = /微信/.test(flat) || head.includes("交易类型") ? "微信" : "支付宝";
  const col = (re: RegExp) => head.findIndex((c) => re.test(c));
  const c = {
    time: col(/^交易(创建)?时间$/),
    type: col(/^收\/支$/),
    amount: col(/^金额/),
    status: col(/^(交易|当前)状态$/),
    product: col(/^商品(说明|名称)?$/),
    target: col(/^交易对方$/),
    txType: col(/^交易(类型|分类)$/),
    id: head.findIndex((h) => /^交易(订单)?号$|^交易单号$/.test(h)),
    remark: col(/^备注$/),
  };
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
  const rows: BillRow[] = [];
  for (const r of table.slice(headAt + 1)) {
    const when = parseWhen(get(r, c.time));
    if (!when) continue;
    const typ = get(r, c.type);
    const status = get(r, c.status);
    let cents = parseYuan(get(r, c.amount));
    const product = get(r, c.product).replace(/^\/$/, "");
    const target = get(r, c.target).replace(/^\/$/, "");
    const txType = get(r, c.txType).replace(/^\/$/, "");
    const remark = get(r, c.remark).replace(/^\/$/, "");
    const note = (product || (txType && target ? `${txType}·${target}` : txType) || remark).slice(0, 200);
    const base = { extId: get(r, c.id) ? `${source}:${get(r, c.id)}` : "", ...when, note, merchant: target.slice(0, 60) };
    const skip = (why: string): BillRow => ({ ...base, kind: "out", amountCents: cents > 0 ? cents : 0, category: "", status: "skip", why });
    if (!(cents > 0)) continue;
    if (/关闭|失败|已退还|已全额退款/.test(status)) {
      rows.push(skip(status));
      continue;
    }
    let kind: EntryKind;
    if (typ === "支出") kind = "out";
    else if (typ === "收入") kind = "in";
    else if (/退款成功|退税成功/.test(status)) kind = "in";
    else {
      rows.push(skip("不计收支（充值、提现、转账到自己这类）"));
      continue;
    }
    const refunded = /退款[（(]\s*[￥¥]?\s*([\d.]+)/.exec(status);
    if (refunded && kind === "out") {
      cents -= parseYuan(refunded[1]);
      if (cents <= 0) {
        rows.push(skip("全退了"));
        continue;
      }
    }
    const fromBill = source === "支付宝" ? ALIPAY_CATS.find(([re]) => re.test(txType))?.[1] : undefined;
    const isRefund = kind === "in" && /退款|退税/.test(`${status}${txType}${product}`);
    const category = isRefund
      ? "退款"
      : categoryFromHistory(kind, note, target) ??
        (kind === "out" && fromBill ? fromBill : guessCategory(kind, `${note} ${target} ${txType}`));
    rows.push({ ...base, kind, amountCents: cents, category: CATEGORIES[kind].some((x) => x.name === category) ? category : "其他", status: "new" });
  }
  return { source, rows };
}


function daysBetween(a: string, b: string) {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400_000;
}

export function markRows(rows: BillRow[]): BillRow[] {
  const used = new Set<number>();
  const haveExt = db.prepare(`SELECT id FROM ledger_entries WHERE ext_id = ? LIMIT 1`);
  const near = db.prepare(
    `SELECT id, date FROM ledger_entries
      WHERE ext_id = '' AND kind = ? AND amount_cents = ? AND date BETWEEN date(?, '-1 day') AND date(?, '+1 day')
      ORDER BY id`
  );
  return rows.map((r) => {
    if (r.status === "skip") return r;
    if (r.extId && haveExt.get(r.extId)) return { ...r, status: "have" };
    const cand = (near.all(r.kind, r.amountCents, r.date, r.date) as { id: number; date: string }[])
      .filter((x) => !used.has(x.id))
      .sort((x, y) => daysBetween(x.date, r.date) - daysBetween(y.date, r.date))[0];
    if (cand) {
      used.add(cand.id);
      return { ...r, status: "match", matchId: cand.id };
    }
    return { ...r, status: "new" };
  });
}


const pending = new Map<string, { at: number; source: string; rows: BillRow[] }>();

export function previewBill(buf: Buffer) {
  const parsed = parseBill(buf);
  if (typeof parsed === "string") return parsed;
  for (const [k, v] of pending) if (Date.now() - v.at > 30 * 60_000) pending.delete(k);
  const rows = markRows(parsed.rows);
  const token = crypto.randomBytes(12).toString("hex");
  pending.set(token, { at: Date.now(), source: parsed.source, rows });
  const count = (s: BillRow["status"]) => rows.filter((r) => r.status === s).length;
  return {
    token,
    source: parsed.source,
    counts: { new: count("new"), match: count("match"), have: count("have"), skip: count("skip") },
    rows,
  };
}

export function commitBill(token: string, bookId: number): { added: number; filled: number } | string {
  const p = pending.get(token);
  if (!p) return "预览过期了，重新选一下文件";
  if (!getBook(bookId)) return "这本账本不在了";
  pending.delete(token);
  const rows = markRows(p.rows);
  let added = 0;
  let filled = 0;
  const fill = db.prepare(
    `UPDATE ledger_entries SET ext_id = ?,
        merchant = CASE WHEN merchant = '' THEN ? ELSE merchant END,
        time = CASE WHEN time = '' THEN ? ELSE time END
      WHERE id = ?`
  );
  db.transaction(() => {
    for (const r of rows) {
      if (r.status === "new") {
        addEntry(
          { bookId, kind: r.kind, amountCents: r.amountCents, category: r.category, note: r.note, merchant: r.merchant, date: r.date, time: r.time },
          { byWho: "me", source: "import", extId: r.extId }
        );
        added++;
      } else if (r.status === "match" && r.matchId) {
        fill.run(r.extId, r.merchant, r.time, r.matchId);
        filled++;
      }
    }
  })();
  console.log(`[ledger] 导入${p.source}账单：新记 ${added} 笔，对上手记的 ${filled} 笔`);
  return { added, filled };
}

export const billLine = (r: BillRow) => `${r.date} ${r.kind === "in" ? "+" : "-"}${yuan(r.amountCents)} ${r.category} ${r.note}`;
