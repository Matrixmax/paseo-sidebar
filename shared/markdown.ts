/**
 * A small Markdown parser for sidechat answers: headings, paragraphs, fenced code, lists, quotes,
 * rules and GFM pipe tables, with bold / italic / inline code / links / strikethrough inline.
 * It tolerates half-streamed input (an unclosed fence is still a code block).
 */

export interface InlineSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  href?: string;
}

export type Align = "left" | "center" | "right" | null;

export type Block =
  | { type: "heading"; level: number; inlines: InlineSpan[] }
  | { type: "paragraph"; inlines: InlineSpan[] }
  | { type: "code"; lang: string; text: string }
  | { type: "list"; items: { ordered: boolean; marker: string; depth: number; inlines: InlineSpan[] }[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "hr" }
  | { type: "table"; align: Align[]; header: InlineSpan[][]; rows: InlineSpan[][][] };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

export function splitRow(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\" && body[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "`") {
      inCode = !inCode;
      current += ch;
    } else if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function alignOf(cell: string): Align {
  const c = cell.trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

function isTableStart(lines: string[], i: number): boolean {
  const head = lines[i];
  const sep = lines[i + 1];
  if (head === undefined || sep === undefined) return false;
  if (!head.includes("|") || !TABLE_SEP.test(sep) || !sep.includes("-")) return false;
  // A lone "---" under a line is a setext heading / rule, not a table.
  return sep.includes("|") || splitRow(head).length > 1;
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    FENCE.test(line) || HEADING.test(line) || HR.test(line) || LIST.test(line) || QUOTE.test(line) || isTableStart(lines, i)
  );
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker[0].repeat(marker.length))) {
        body.push(lines[i]);
        i++;
      }
      i++; // closing fence (or end of input while streaming)
      blocks.push({ type: "code", lang: fence[2] ?? "", text: body.join("\n") });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, inlines: parseInline(heading[2]) });
      i++;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map(alignOf);
      const rows: InlineSpan[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitRow(lines[i]);
        while (cells.length < header.length) cells.push("");
        rows.push(cells.slice(0, header.length).map((cell) => parseInline(cell)));
        i++;
      }
      while (align.length < header.length) align.push(null);
      blocks.push({ type: "table", align: align.slice(0, header.length), header: header.map((cell) => parseInline(cell)), rows });
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        inner.push((QUOTE.exec(lines[i]) as RegExpExecArray)[1]);
        i++;
      }
      blocks.push({ type: "quote", blocks: parseMarkdown(inner.join("\n")) });
      continue;
    }

    if (LIST.test(line)) {
      const items: { ordered: boolean; marker: string; depth: number; inlines: InlineSpan[] }[] = [];
      const indents: number[] = [];
      while (i < lines.length) {
        const match = LIST.exec(lines[i]);
        if (match) {
          const indent = match[1].replace(/\t/g, "  ").length;
          while (indents.length && indent < indents[indents.length - 1]) indents.pop();
          if (!indents.length || indent > indents[indents.length - 1]) indents.push(indent);
          const ordered = /\d/.test(match[2]);
          items.push({
            ordered,
            marker: ordered ? match[2].replace(")", ".") : "•",
            depth: indents.length - 1,
            inlines: parseInline(match[3]),
          });
          i++;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          // Lazy continuation line of the previous item.
          const last = items[items.length - 1];
          last.inlines = [...last.inlines, { text: " " }, ...parseInline(lines[i].trim())];
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", items });
      continue;
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "paragraph", inlines: parseInline(para.join("\n")) });
  }
  return blocks;
}

type Style = Omit<InlineSpan, "text">;

/** Inline Markdown into styled spans. Unmatched markers stay as literal text. */
export function parseInline(text: string, style: Style = {}): InlineSpan[] {
  const out: InlineSpan[] = [];
  const push = (value: string, extra: Style = {}) => {
    if (!value) return;
    const span: InlineSpan = { text: value, ...style, ...extra };
    const prev = out[out.length - 1];
    if (prev && sameStyle(prev, span)) prev.text += value;
    else out.push(span);
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    if (rest[0] === "\\" && rest.length > 1 && /[\\`*_[\]()#+\-.!|~]/.test(rest[1])) {
      push(rest[1]);
      i += 2;
      continue;
    }
    if (rest[0] === "`") {
      const ticks = /^`+/.exec(rest)?.[0] ?? "`";
      const end = rest.indexOf(ticks, ticks.length);
      if (end > 0) {
        push(rest.slice(ticks.length, end).replace(/^ (.*) $/, "$1"), { code: true });
        i += end + ticks.length;
        continue;
      }
    }
    const link = /^\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest);
    if (link) {
      for (const span of parseInline(link[1], { ...style, href: link[2] })) out.push(span);
      i += link[0].length;
      continue;
    }
    const auto = /^<(https?:\/\/[^>\s]+)>/.exec(rest);
    if (auto) {
      push(auto[1], { href: auto[1] });
      i += auto[0].length;
      continue;
    }
    const emph = /^(\*\*\*|___|\*\*|__|~~|\*|_)/.exec(rest);
    if (emph) {
      const marker = emph[1];
      // "_" inside a word (snake_case) is literal.
      const wordBefore = i > 0 && /\w/.test(text[i - 1]);
      const close = findClose(text, i + marker.length, marker);
      if (close > i + marker.length && !(marker[0] === "_" && wordBefore)) {
        const inner = text.slice(i + marker.length, close);
        const next: Style = { ...style };
        if (marker === "~~") next.strike = true;
        else if (marker.length === 3) {
          next.bold = true;
          next.italic = true;
        } else if (marker.length === 2) next.bold = true;
        else next.italic = true;
        for (const span of parseInline(inner, next)) out.push(span);
        i = close + marker.length;
        continue;
      }
    }
    // Plain run up to the next special character.
    const plain = /^[^\\`[<*_~]+/.exec(rest);
    if (plain) {
      push(plain[0]);
      i += plain[0].length;
    } else {
      push(rest[0]);
      i += 1;
    }
  }
  return out;
}

function findClose(text: string, from: number, marker: string): number {
  if (/^\s/.test(text.slice(from, from + 1))) return -1;
  let j = from;
  while (j < text.length) {
    if (text[j] === "\\") {
      j += 2;
      continue;
    }
    if (text[j] === "`") {
      const end = text.indexOf("`", j + 1);
      j = end < 0 ? j + 1 : end + 1;
      continue;
    }
    if (text.startsWith(marker, j) && !/\s/.test(text[j - 1] ?? "")) {
      // "**" must not be taken as the closer of "*".
      if (marker.length === 1 && text[j + 1] === marker) {
        j += 2;
        continue;
      }
      if (marker[0] === "_" && /\w/.test(text[j + marker.length] ?? "")) {
        j += 1;
        continue;
      }
      return j;
    }
    j++;
  }
  return -1;
}

function sameStyle(a: InlineSpan, b: InlineSpan): boolean {
  return (
    !!a.bold === !!b.bold &&
    !!a.italic === !!b.italic &&
    !!a.code === !!b.code &&
    !!a.strike === !!b.strike &&
    a.href === b.href
  );
}

export function plainText(spans: readonly InlineSpan[]): string {
  return spans.map((span) => span.text).join("");
}
