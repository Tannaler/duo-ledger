import path from "node:path";

/** 给 Agent 看的工具说明里怎么称呼记账的人 */
export const ME = process.env.LEDGER_ME || "用户";
/** 页面上 Agent 记的那几笔标成「XX 记的」 */
export const AI = process.env.LEDGER_AI || "Agent";
export const DATA_DIR = path.resolve(process.env.LEDGER_DATA || path.join(__dirname, "..", "..", "data"));
export const HOST = process.env.LEDGER_HOST || "127.0.0.1";
export const PORT = Number(process.env.LEDGER_PORT) || 8799;
export const PASSWORD = process.env.LEDGER_PASSWORD || "";
