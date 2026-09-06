export type ToolCall = {
  name: string;
  input: Record<string, unknown>;
  output: string;
  status?: "running" | "success" | "error";
};

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolCall[];
  metadata?: {
    slackUserId?: string;
    slackUserName?: string;
    slackMessageTs?: string;
  } | null;
};
