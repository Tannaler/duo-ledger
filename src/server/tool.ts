export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required: string[] };
}
export interface Tool {
  definition: ToolDefinition;
  handler: (args: Record<string, unknown>) => string;
}
export function def(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDefinition {
  return { name, description, inputSchema: { type: "object", properties, required } };
}
