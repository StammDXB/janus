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
}

export interface CompleteResult {
  text: string;
  model: string;
}

export interface LLMPort {
  complete(req: CompleteRequest): Promise<CompleteResult>;
}
