// engine/src/kernel/panel/markdown.ts — escape-first safe markdown renderer.
//
// Algorithm: escape ALL HTML first (escapeHtml), THEN apply a minimal
// formatting subset on the already-escaped text. Because escaping runs
// first, no raw model- or corpus-derived text can ever reach the HTML sink
// unescaped — formatting only adds tags around content that is already
// inert.
import { escapeHtml } from "./render.js";

const HTTP_URL = /^https?:\/\//;

// Inline pass — code/bold/italic/links — runs on already-escaped text.
function renderInline(text: string): string {
  let out = text;
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => `<code>${code}</code>`);
  out = out.replace(/\*\*([^*]+)\*\*/g, (_m, t: string) => `<strong>${t}</strong>`);
  out = out.replace(/\*([^*]+)\*/g, (_m, t: string) => `<em>${t}</em>`);
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, t: string, url: string) => {
    if (!HTTP_URL.test(url)) return t; // non-http scheme (javascript:, data:, ...) -> plain text, never an anchor
    return `<a href="${url}" rel="noopener noreferrer" target="_blank">${t}</a>`;
  });
  return out;
}

interface BlockResult {
  html: string;
  next: number;
}

function consumeFencedCode(lines: string[], start: number): BlockResult {
  const body: string[] = [];
  let i = start + 1;
  while (i < lines.length && !/^```/.test(lines[i])) {
    body.push(lines[i]);
    i++;
  }
  if (i < lines.length) i++; // skip closing fence
  return { html: `<pre><code>${body.join("\n")}</code></pre>`, next: i };
}

function consumeHeading(lines: string[], start: number, level: number): BlockResult {
  const text = lines[start].replace(/^#{1,3}\s+/, "");
  return { html: `<h${level}>${renderInline(text)}</h${level}>`, next: start + 1 };
}

function consumeList(lines: string[], start: number, itemPattern: RegExp, tag: "ul" | "ol"): BlockResult {
  const items: string[] = [];
  let i = start;
  while (i < lines.length && itemPattern.test(lines[i])) {
    items.push(`<li>${renderInline(lines[i].replace(itemPattern, ""))}</li>`);
    i++;
  }
  return { html: `<${tag}>${items.join("")}</${tag}>`, next: i };
}

function isBlockBoundary(line: string): boolean {
  return line.trim() === "" || /^```/.test(line) || /^#{1,3}\s/.test(line) || /^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line);
}

function consumeParagraph(lines: string[], start: number): BlockResult {
  const body: string[] = [];
  let i = start;
  while (i < lines.length && !isBlockBoundary(lines[i])) {
    body.push(lines[i]);
    i++;
  }
  return { html: `<p>${renderInline(body.join("<br>"))}</p>`, next: i };
}

function nextBlock(lines: string[], i: number): BlockResult | null {
  const line = lines[i];
  if (/^```/.test(line)) return consumeFencedCode(lines, i);
  const heading = line.match(/^(#{1,3})\s+/);
  if (heading) return consumeHeading(lines, i, heading[1].length);
  if (/^[-*]\s+/.test(line)) return consumeList(lines, i, /^[-*]\s+/, "ul");
  if (/^\d+\.\s+/.test(line)) return consumeList(lines, i, /^\d+\.\s+/, "ol");
  if (line.trim() === "") return null;
  return consumeParagraph(lines, i);
}

function blockPass(escaped: string): string {
  const lines = escaped.split("\n");
  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const block = nextBlock(lines, i);
    if (block === null) {
      i++; // blank line between blocks
      continue;
    }
    blocks.push(block.html);
    i = block.next;
  }
  return blocks.join("\n");
}

export function renderMarkdownSafe(src: string): string {
  return blockPass(escapeHtml(src));
}
