import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import { PASSWORD } from "./config";
import { handleRpc } from "./mcp";
import { ledgerRouter } from "./routes";

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const same = (a: string, b: string) => {
  const h = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

export const app = express();
app.disable("x-powered-by");

app.use((req, res, next) => {
  // 别的网站不能借浏览器来动账本
  const origin = req.headers.origin;
  if (origin) {
    let host = "";
    try {
      host = new URL(origin).host;
    } catch {
      /* 认不出来就当外人 */
    }
    if (host !== req.headers.host) return void res.status(403).json({ error: "不接受别的网站发来的请求" });
  }
  if (!PASSWORD) {
    if (!LOCAL.test(req.headers.host ?? "")) return void res.status(403).json({ error: "没设密码时只能在本机打开" });
    return next();
  }
  const auth = req.headers.authorization ?? "";
  let given = "";
  if (/^Bearer /i.test(auth)) given = auth.slice(7);
  else if (/^Basic /i.test(auth)) given = Buffer.from(auth.slice(6), "base64").toString("utf8").replace(/^[^:]*:/, "");
  if (given && same(given, PASSWORD)) return next();
  res.setHeader("WWW-Authenticate", 'Basic realm="duo-ledger", charset="UTF-8"');
  res.status(401).json({ error: "要密码" });
});

app.use(express.json({ limit: "1mb" }));
app.use("/api/ledger", ledgerRouter);
app.post("/mcp", (req, res) => {
  const out = handleRpc(req.body);
  if (out) res.json(out);
  else res.status(202).end();
});
app.all("/mcp", (_req, res) => void res.status(405).json({ error: "只收 POST" }));
app.use(express.static(path.join(__dirname, "..", "web")));
app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[ledger]", err.message);
  res.status(err.status ?? 500).json({ error: err.status === 413 ? "文件太大了" : "出错了" });
});
