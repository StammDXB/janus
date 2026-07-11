// ── Heading-aware markdown chunker with lenient frontmatter ─────────────────
//
// Pure, deterministic, no fs. Turns one markdown file's text into search
// chunks that carry title, heading path, and tags. Fitted to the real corpus:
// frontmatter tags appear as unquoted inline arrays (`tags: [a, b]`) or
// JSON-style quoted arrays (`tags: ["a","b"]`); headings h1-h3 split chunks
// (h4+ stays inside its h3 parent); wikilinks are ignored.

import type { Realm } from "../realm.js";

export interface CorpusChunkMeta {
  relPath: string;
  vault: string;
  realm: Realm;
}

export interface CorpusChunk {
  relPath: string;
  vault: string;
  realm: Realm;
  title: string;
  heading: string;
  tags: string[];
  text: string;
  startLine: number;
}

export interface Frontmatter {
  tags: string[];
  title: string | null;
}

export const MAX_CHUNK_CHARS = 2000;

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const HEADING_RE = /^(#{1,3})\s+(.*)$/;

/** Never throws — any doubt about the frontmatter block yields { tags: [], title: null }. */
export function extractFrontmatter(text: string): Frontmatter {
  try {
    const m = text.match(FRONTMATTER_RE);
    if (!m) return { tags: [], title: null };
    const block = m[1];
    return { tags: parseTags(block), title: parseTitle(block) };
  } catch {
    return { tags: [], title: null };
  }
}

function parseTags(block: string): string[] {
  const m = block.match(/^tags:\s*\[(.*)\]\s*$/m);
  if (!m) return [];
  return m[1]
    .split(",")
    .map((t) => t.trim().replace(/^["']|["']$/g, ""))
    .filter((t) => t.length > 0);
}

function parseTitle(block: string): string | null {
  const m = block.match(/^title:\s*(.+)\s*$/m);
  if (!m) return null;
  const title = m[1].trim().replace(/^["']|["']$/g, "");
  return title.length > 0 ? title : null;
}

interface Section {
  heading: string;
  startLine: number;
  lines: string[];
}

export function chunkMarkdown(text: string, meta: CorpusChunkMeta): CorpusChunk[] {
  const allLines = text.split(/\r?\n/);
  const fmMatch = text.match(FRONTMATTER_RE);
  const fm = extractFrontmatter(text);
  const bodyStartLine = fmMatch ? fmMatch[0].split(/\r?\n/).length - 1 : 1;
  const bodyLines = allLines.slice(bodyStartLine - 1);

  const sections = splitIntoSections(bodyLines, bodyStartLine);
  const title = deriveTitle(sections, fm, meta.relPath);
  const chunks: CorpusChunk[] = [];
  for (const section of sections) {
    const sectionText = section.lines.join("\n");
    for (const piece of splitSection(sectionText)) {
      chunks.push({
        relPath: meta.relPath,
        vault: meta.vault,
        realm: meta.realm,
        title,
        heading: section.heading,
        tags: fm.tags,
        text: piece.text,
        startLine: section.startLine + piece.lineOffset,
      });
    }
  }
  return chunks;
}

function splitIntoSections(bodyLines: string[], bodyStartLine: number): Section[] {
  const stack: { level: number; heading: string }[] = [];
  const sections: Section[] = [];
  let current: Section = { heading: "", startLine: bodyStartLine, lines: [] };
  let hasHeadingYet = false;

  for (let i = 0; i < bodyLines.length; i++) {
    const line = bodyLines[i];
    const m = line.match(HEADING_RE);
    if (m) {
      if (hasHeadingYet || current.lines.length > 0) sections.push(current);
      const level = m[1].length;
      const label = m[2].trim();
      while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, heading: label });
      current = {
        heading: stack.map((s) => s.heading).join(" > "),
        startLine: bodyStartLine + i,
        lines: [line],
      };
      hasHeadingYet = true;
    } else {
      current.lines.push(line);
    }
  }
  sections.push(current);
  return sections.filter((s) => s.lines.some((l) => l.trim().length > 0) || s.heading !== "");
}

function deriveTitle(sections: Section[], fm: Frontmatter, relPath: string): string {
  const h1 = sections.find((s) => s.heading !== "" && !s.heading.includes(">"));
  if (h1) return h1.heading;
  if (fm.title) return fm.title;
  const base = relPath.split("/").pop() ?? relPath;
  return base.endsWith(".md") ? base.slice(0, -3) : base;
}

/** Splits an oversize section's text into <= MAX_CHUNK_CHARS pieces on paragraph boundaries. */
function splitSection(text: string): { text: string; lineOffset: number }[] {
  if (text.length <= MAX_CHUNK_CHARS) return [{ text, lineOffset: 0 }];

  const paragraphs = text.split(/\n\n+/);
  const pieces: { text: string; lineOffset: number }[] = [];
  let buf: string[] = [];
  let bufLen = 0;
  let lineCursor = 0;
  let pieceStartLine = 0;

  const flush = () => {
    if (buf.length === 0) return;
    pieces.push({ text: buf.join("\n\n"), lineOffset: pieceStartLine });
    buf = [];
    bufLen = 0;
  };

  for (const para of paragraphs) {
    const addLen = para.length + (buf.length > 0 ? 2 : 0);
    if (bufLen + addLen > MAX_CHUNK_CHARS && buf.length > 0) {
      flush();
      pieceStartLine = lineCursor;
    }
    buf.push(para);
    bufLen += addLen;
    lineCursor += para.split("\n").length + 1;
  }
  flush();
  return pieces.length > 0 ? pieces : [{ text, lineOffset: 0 }];
}
