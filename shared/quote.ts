export interface SidechatQuote {
  id: string;
  text: string;
}

/** Longest selection kept per quote; longer ones keep the head and tail. */
export const MAX_QUOTE_CHARS = 6000;

export function capQuote(text: string): string {
  if (text.length <= MAX_QUOTE_CHARS) return text;
  const half = Math.floor(MAX_QUOTE_CHARS / 2);
  return `${text.slice(0, half)}\n…\n${text.slice(-half)}`;
}

/** The question actually sent: the quoted selections first (as Markdown quotes), then the user's text. */
export function composeQuestion(quotes: readonly SidechatQuote[], draft: string): string {
  const text = draft.trim();
  if (!quotes.length) return text;
  const blocks = quotes.map((q) =>
    capQuote(q.text)
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n"),
  );
  const ask = text || (quotes.length === 1 ? "Explain this." : "Explain these.");
  return `${blocks.join("\n\n")}\n\n${ask}`;
}

/** One-line preview for a quote chip. */
export function quotePreview(text: string, max = 60): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Inverse of composeQuestion, for display: leading "> " blocks become quotes. */
export function splitQuestion(question: string): { quotes: string[]; rest: string } {
  const lines = question.split("\n");
  const quotes: string[] = [];
  let current: string[] | null = null;
  let i = 0;
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith(">")) {
      current ??= [];
      current.push(line.replace(/^> ?/, ""));
    } else if (!line.trim()) {
      if (current) quotes.push(current.join("\n"));
      current = null;
    } else break;
  }
  if (current) quotes.push(current.join("\n"));
  if (!quotes.length) return { quotes: [], rest: question };
  return { quotes, rest: lines.slice(i).join("\n").trim() };
}
