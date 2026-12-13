import { buildLedgerTools } from "./tools";

/** MCP 的最小实现：只有工具。stdio 和 HTTP 共用这一个函数，返回 null 表示这条不用回 */
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

interface Rpc {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export function handleRpc(msg: unknown): object | null {
  const m = msg as Rpc;
  if (!m || typeof m !== "object" || typeof m.method !== "string") {
    return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "不是有效的请求" } };
  }
  if (m.id === undefined || m.id === null) return null;
  const ok = (result: object) => ({ jsonrpc: "2.0", id: m.id, result });
  const bad = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });

  if (m.method === "initialize") {
    const want = String(m.params?.protocolVersion ?? "");
    return ok({
      protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: "duo-ledger", version: "0.1.0" },
    });
  }
  if (m.method === "ping") return ok({});
  if (m.method === "tools/list") return ok({ tools: buildLedgerTools().map((t) => t.definition) });
  if (m.method === "tools/call") {
    const tool = buildLedgerTools().find((t) => t.definition.name === m.params?.name);
    if (!tool) return bad(-32602, `没有这个工具：${String(m.params?.name)}`);
    try {
      const text = tool.handler((m.params?.arguments as Record<string, unknown>) ?? {});
      return ok({ content: [{ type: "text", text }] });
    } catch (err) {
      return ok({ content: [{ type: "text", text: `没做成：${(err as Error).message}` }], isError: true });
    }
  }
  return bad(-32601, `不支持 ${m.method}`);
}
