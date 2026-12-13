import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-ledger-"));
process.env.LEDGER_DATA = dir;
process.env.LEDGER_PASSWORD = "";
const require = createRequire(import.meta.url);
const L = require("../dist/server/ledger.js");
const F = require("../dist/server/funds.js");
const R = require("../dist/server/repeat.js");
const { db } = require("../dist/server/db.js");
const { handleRpc } = require("../dist/server/mcp.js");
const { todayYmd } = require("../dist/server/dates.js");
const call = (name, args) => handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }).result.content[0].text;
const count = () => db.prepare("SELECT COUNT(*) n FROM ledger_entries").get().n;
const balance = (n) => F.fundByName(n).balanceCents;

test("从哪付才扣；改账、删账会退回", () => {
  call("ledger_money", { action: "set", name: "零花钱", balance: 1000 });
  const id = Number(/#(\d+)/.exec(call("ledger_add", { amount: 20.5, note: "午饭", from: "零花钱" }))[1]);
  assert.equal(balance("零花钱"), 97950);
  call("ledger_change", { id, amount: 30 });
  assert.equal(balance("零花钱"), 97000);
  call("ledger_change", { id, from: "无" });
  assert.equal(balance("零花钱"), 100000);
  call("ledger_change", { id, from: "零花钱" });
  call("ledger_remove", { id });
  assert.equal(balance("零花钱"), 100000);
});

test("存进去就算花销的，从里面花不重复记支出", () => {
  call("ledger_money", { action: "set", name: "宠物基金", balance: 50, kind: "purpose", spent_on_save: true });
  const n = count();
  call("ledger_add", { amount: 12, note: "罐头", from: "宠物基金" });
  assert.equal(count(), n);
  assert.equal(balance("宠物基金"), 3800);
});

test("固定收支：31 号落在月末、补记、不重复", () => {
  const fund = F.fundByName("宠物基金");
  R.saveRepeat({ kind: "out", amount: 10, note: "会员", every: "month", onDay: 31, startDate: "2030-01-01" });
  const save = R.saveRepeat({ kind: "save", amount: 5, note: "每周存", every: "week", onDay: 1, toFundId: fund.id, startDate: "2030-01-01" });
  R.runRepeats("2030-03-01");
  const days = db.prepare("SELECT date FROM ledger_entries WHERE note = '会员' ORDER BY date").all().map((r) => r.date);
  assert.deepEqual(days, ["2030-01-31", "2030-02-28"]);
  const n = count();
  assert.deepEqual(R.runRepeats("2030-03-01"), []);
  db.prepare("UPDATE ledger_repeats SET last_done = NULL").run();
  assert.deepEqual(R.runRepeats("2030-03-01"), [], "记号丢了也不会重记");
  assert.equal(count(), n);
  F.deleteFund(fund.id);
  assert.equal(R.getRepeat(save.id).active, false);
});

test("月底结余只划一次，负的不划", () => {
  const big = F.saveFund({ name: "存款", kind: "fixed", balanceCents: 0 });
  F.setSweep(big.id, null);
  F.setMeta("sweep_since", "2031-01");
  const add = (o) => L.addEntry(L.normalizeEntry(o));
  add({ kind: "in", amount: 100, date: "2031-01-05" });
  add({ amount: 40, date: "2031-01-06" });
  add({ amount: 40, date: "2031-02-06" });
  db.prepare("UPDATE ledger_repeats SET active = 0").run();
  R.runSweeps("2031-03-02");
  R.runSweeps("2031-03-02");
  assert.equal(balance("存款"), 6000);
  F.setSweep(null, null);
});

test("出错时整笔撤回", () => {
  const n = count();
  assert.throws(() => db.transaction(() => { L.addEntry(L.normalizeEntry({ amount: 1 })); throw new Error("x"); })());
  assert.equal(count(), n);
  L.addEntry(L.normalizeEntry({ amount: 1 }));
  assert.equal(count(), n + 1);
});

test("MCP stdio：握手、列工具、记一笔", async () => {
  const p = spawn(process.execPath, ["dist/server/stdio.js"], { env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  const lines = [];
  let buf = "";
  const got = new Promise((ok) => p.stdout.on("data", (d) => {
    buf += d;
    const a = buf.split("\n"); buf = a.pop(); lines.push(...a.map((x) => JSON.parse(x)));
    if (lines.length === 3) ok();
  }));
  const say = (o) => p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n");
  say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } });
  say({ method: "notifications/initialized" });
  say({ id: 2, method: "tools/list" });
  say({ id: 3, method: "tools/call", params: { name: "ledger_add", arguments: { amount: 28, note: "午饭" } } });
  await got; p.stdin.end();
  assert.equal(lines[0].result.protocolVersion, "2025-06-18");
  assert.equal(lines[1].result.tools.length, 7);
  assert.match(lines[2].result.content[0].text, /^记好了/);
});

test("网页接口：别的网站和陌生域名进不来；账单导两次不重复", async () => {
  const { app } = require("../dist/server/app.js");
  const srv = app.listen(0, "127.0.0.1"); await new Promise((r) => srv.once("listening", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  assert.equal((await fetch(base + "/")).status, 200);
  assert.equal((await fetch(base + "/api/ledger/books", { headers: { Origin: "https://evil.example" } })).status, 403);
  const rebinding = await new Promise((ok) => http.get(base + "/api/ledger/books", { headers: { Host: "evil.example" } }, (r) => ok(r.statusCode)));
  assert.equal(rebinding, 403);
  const csv = "支付宝账单\n交易时间,交易分类,交易对方,商品说明,收/支,金额,交易状态,交易订单号\n2030-05-01 12:00:00,餐饮美食,小店,面,支出,19.90,交易成功,A1\n2030-05-02 12:00:00,其他,自己,提现,不计收支,9.00,交易成功,A2\n";
  const up = async () => (await fetch(base + "/api/ledger/import/preview", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: csv })).json();
  const one = await up();
  assert.deepEqual(one.counts, { new: 1, match: 0, have: 0, skip: 1 });
  await fetch(base + "/api/ledger/import/commit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: one.token, bookId: 1 }) });
  assert.equal((await up()).counts.have, 1);
  srv.close();
});

test("设了密码就要密码；没密码不许开到外网", async () => {
  const port = 18799;
  const run = (env) => spawn(process.execPath, ["dist/server/index.js"], { env: { ...process.env, NODE_NO_WARNINGS: "1", LEDGER_PORT: String(port), LEDGER_HOST: "0.0.0.0", ...env } });
  const bad = run({});
  assert.equal(await new Promise((r) => bad.on("exit", r)), 1);
  const p = run({ LEDGER_PASSWORD: "test-only" });
  await new Promise((r) => p.stdout.once("data", r));
  const u = `http://127.0.0.1:${port}/api/ledger/books`;
  assert.equal((await fetch(u)).status, 401);
  assert.equal((await fetch(u, { headers: { Authorization: "Bearer nope" } })).status, 401);
  assert.equal((await fetch(u, { headers: { Authorization: "Bearer test-only" } })).status, 200);
  p.kill();
});

test("两个进程一起到点，也只记一次", async () => {
  R.saveRepeat({ amount: 7, note: "双开", every: "day", startDate: todayYmd() });
  const code = 'require("./dist/server/repeat.js").runRepeats()';
  await Promise.all([1, 2, 3].map(() => new Promise((r) => spawn(process.execPath, ["-e", code], { env: process.env }).on("exit", r))));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM ledger_entries WHERE note = '双开'").get().n, 1);
});
