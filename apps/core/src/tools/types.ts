import type { DrawingRef, JsonSchema, ToolRisk, ToolServerInfo } from "@t3lab/protocol";

export interface ToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema: JsonSchema;
  risk: ToolRisk;
}

export interface ToolOutput {
  text: string;
  isError: boolean;
  /** Places in drawing sets the result is about. */
  refs?: DrawingRef[];
}

export interface CallContext {
  conversationId: string;
  /** Folder of the conversation's project, if set. */
  rootFolder: string | null;
  signal?: AbortSignal;
}

/** A source of tools: a built-in module or one MCP server. */
export interface ToolServer {
  readonly id: string;
  readonly label: string;
  readonly kind: ToolServerInfo["kind"];
  start(): Promise<void>;
  stop(): Promise<void>;
  info(): ToolServerInfo;
  listTools(): ToolDef[];
  call(name: string, args: unknown, ctx: CallContext): Promise<ToolOutput>;
}
