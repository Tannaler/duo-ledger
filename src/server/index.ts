import { app } from "./app";
import { HOST, PASSWORD, PORT } from "./config";
import { startLedgerRepeats } from "./repeat";

if (!PASSWORD && !["127.0.0.1", "localhost", "::1"].includes(HOST)) {
  console.error("要让别的设备也能打开，先设 LEDGER_PASSWORD。没有密码时只能监听本机。");
  process.exit(1);
}
app.listen(PORT, HOST, () => {
  console.log(`账本开好了：http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  startLedgerRepeats();
});
