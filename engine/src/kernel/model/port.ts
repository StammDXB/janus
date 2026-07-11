export type TaskClass =
  | "chat" | "task"
  | "score" | "consolidate"
  | "predict" | "prepare" | "curate" | "feedback"
  | "judge" | "audit";

export interface Capabilities {
  needsTools?: boolean;
  needsLongContext?: boolean;
  needsVision?: boolean;
  minReasoning?: "low" | "medium" | "high";
  privacyLocalOnly?: boolean;
}

export interface Message {
  role: "user" | "assistant";
  content: string;
}

export interface CompleteRequest {
  system: string;
  messages: Message[];
  caps?: Capabilities;
  task?: TaskClass;
  model?: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export interface CompleteResult {
  text: string;
  model: string;
  usage?: TokenUsage;   // real SDK usage when available
  costUSD?: number;     // real billed cost when available
}

export interface LLMPort {
  complete(req: CompleteRequest): Promise<CompleteResult>;
}
