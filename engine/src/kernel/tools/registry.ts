import type { Tool } from "./types.js";

export function findTool(tools: Tool[], name: string): Tool | undefined {
  return tools.find((t) => t.name === name);
}

export function renderToolCatalog(tools: Tool[]): string {
  const lines = [
    "## Tools",
    "",
    'To use a tool, reply with ONLY a fenced ```json block: {"tool":"<name>","args":{...}} — otherwise answer normally.',
    "",
  ];
  for (const tool of tools) {
    lines.push(`- \`${tool.name}\` — ${tool.description} (${tool.autonomy})`);
  }
  return lines.join("\n");
}
