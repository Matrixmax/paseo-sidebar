const MAX_TRANSCRIPT_CHARS = 60_000;

interface TimelineEntryLike {
  item: { type: string };
}

/** Renders Paseo timeline entries as a plain conversation, newest kept when it's too long. */
export function transcriptFromTimeline(entries: readonly TimelineEntryLike[], max = MAX_TRANSCRIPT_CHARS): string {
  const lines: string[] = [];
  for (const entry of entries) {
    const item = entry.item as { type: string; text?: unknown; name?: unknown };
    if (item.type === "user_message" && typeof item.text === "string") lines.push(`User: ${item.text}`);
    else if (item.type === "assistant_message" && typeof item.text === "string") lines.push(`Assistant: ${item.text}`);
    else if (item.type === "tool_call" && typeof item.name === "string") lines.push(`[tool call: ${item.name}]`);
  }
  const text = lines.join("\n\n");
  return text.length > max ? `…${text.slice(text.length - max)}` : text;
}
