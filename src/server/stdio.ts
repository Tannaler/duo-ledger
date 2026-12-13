import readline from "node:readline";
// stdout 只能出协议消息，日志一律走 stderr
console.log = (...a: unknown[]) => console.error(...a);
import { handleRpc } from "./mcp";
import { startLedgerRepeats } from "./repeat";

startLedgerRepeats();
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let out: object | null;
  try {
    out = handleRpc(JSON.parse(line));
  } catch {
    out = { jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是 JSON" } };
  }
  if (out) process.stdout.write(`${JSON.stringify(out)}\n`);
});
rl.on("close", () => process.exit(0));
