import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { copyText, ScrollView } from "@getpaseo/plugin/client/react-native";
import { Fragment, memo, useMemo, useState } from "react";
import { Pressable, Text, type TextStyle, View } from "react-native";
import { type Align, type Block, type InlineSpan, parseMarkdown, plainText } from "../shared/markdown";
import { lineFor, rel, type Typography, useTypography } from "./typography";

/** Heading size offsets from the body size, h1..h6. */
const HEADING_DELTA = [0, 4, 2.5, 1.5, 0.5, 0, 0];

function Inline({ spans, theme, t, base }: { spans: readonly InlineSpan[]; theme: PluginTheme; t: Typography; base?: TextStyle }) {
  const c = theme.colors;
  return (
    <>
      {spans.map((span, i) => {
        const style: TextStyle = {};
        if (span.bold) style.fontWeight = "700";
        if (span.italic) style.fontStyle = "italic";
        if (span.strike) style.textDecorationLine = "line-through";
        if (span.code) {
          style.fontFamily = t.mono;
          style.fontSize = t.code;
          style.backgroundColor = c.surface2;
        }
        if (span.href) {
          style.color = c.accent;
          style.textDecorationLine = "underline";
          const href = span.href;
          return (
            <Text key={i} style={style} onPress={() => void openExternalUrl(href).catch(() => {})}>
              {span.text}
            </Text>
          );
        }
        return (
          <Text key={i} style={style}>
            {span.text}
          </Text>
        );
      })}
    </>
  );
}

function CodeBlock({ text, lang, theme, t }: { text: string; lang: string; theme: PluginTheme; t: Typography }) {
  const c = theme.colors;
  const [copied, setCopied] = useState(false);
  return (
    <View style={{ borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 4 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -4) }}>{lang}</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            void copyText(text).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              },
              () => {},
            )
          }
        >
          <Text style={{ color: c.foregroundMuted, fontSize: rel(t.ui, -4) }}>{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8, paddingTop: 2 }}>
        <Text selectable style={{ color: c.foreground, fontFamily: t.mono, fontSize: t.code, lineHeight: lineFor(t.code, 1.4) }}>
          {text}
        </Text>
      </ScrollView>
    </View>
  );
}

/** Rough display width of a string at `size` px: CJK is about twice as wide as Latin. */
function textWidth(text: string, size: number): number {
  let width = 0;
  for (const ch of text) width += /[\u1100-\uffff]/.test(ch) ? size * 1.04 : size * 0.58;
  return width;
}

const MIN_COL = 48;
const MAX_COL = 300;

function Table({
  block,
  theme,
  t,
}: {
  block: Extract<Block, { type: "table" }>;
  theme: PluginTheme;
  t: Typography;
}) {
  const c = theme.colors;
  const size = rel(t.content, -2);
  const widths = useMemo(
    () =>
      block.header.map((head, col) => {
        const longest = Math.max(
          textWidth(plainText(head), size),
          ...block.rows.map((row) => textWidth(plainText(row[col] ?? []), size)),
        );
        return Math.round(Math.min(MAX_COL * (size / 12), Math.max(MIN_COL, longest + 18)));
      }),
    [block, size],
  );
  const cell = (spans: InlineSpan[], col: number, header: boolean, last: boolean) => {
    const align: Align = block.align[col] ?? null;
    return (
      <View
        key={col}
        style={{
          width: widths[col],
          paddingHorizontal: 8,
          paddingVertical: 5,
          borderRightWidth: last ? 0 : 1,
          borderRightColor: c.border,
        }}
      >
        <Text
          selectable
          style={{
            color: c.foreground,
            fontSize: size,
            lineHeight: lineFor(size, 1.4),
            fontWeight: header ? "700" : "400",
            textAlign: align ?? "left",
          }}
        >
          <Inline spans={spans} theme={theme} t={t} base={{ fontSize: size }} />
        </Text>
      </View>
    );
  };
  return (
    <ScrollView horizontal>
      <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 6, overflow: "hidden" }}>
        <View style={{ flexDirection: "row", backgroundColor: c.surface2 }}>
          {block.header.map((spans, col) => cell(spans, col, true, col === block.header.length - 1))}
        </View>
        {block.rows.map((row, r) => (
          <View
            key={r}
            style={{
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: c.border,
              backgroundColor: r % 2 ? c.surface1 : c.surface0,
            }}
          >
            {row.map((spans, col) => cell(spans, col, false, col === row.length - 1))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Blocks({ blocks, theme, t }: { blocks: readonly Block[]; theme: PluginTheme; t: Typography }) {
  const c = theme.colors;
  const text: TextStyle = { color: c.foreground, fontSize: t.content, lineHeight: lineFor(t.content) };
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.type) {
          case "heading":
            return (
              <Text
                key={i}
                selectable
                style={{
                  ...text,
                  fontSize: t.content + HEADING_DELTA[block.level],
                  lineHeight: lineFor(t.content + HEADING_DELTA[block.level]),
                  fontWeight: "700",
                }}
              >
                <Inline spans={block.inlines} theme={theme} t={t} />
              </Text>
            );
          case "paragraph":
            return (
              <Text key={i} selectable style={text}>
                <Inline spans={block.inlines} theme={theme} t={t} />
              </Text>
            );
          case "code":
            return <CodeBlock key={i} text={block.text} lang={block.lang} theme={theme} t={t} />;
          case "hr":
            return <View key={i} style={{ height: 1, backgroundColor: c.border, marginVertical: 2 }} />;
          case "quote":
            return (
              <View key={i} style={{ borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10, gap: 6, opacity: 0.85 }}>
                <Blocks blocks={block.blocks} theme={theme} t={t} />
              </View>
            );
          case "list":
            return (
              <View key={i} style={{ gap: 3 }}>
                {block.items.map((item, j) => (
                  <View key={j} style={{ flexDirection: "row", paddingLeft: item.depth * 14 }}>
                    <Text style={{ ...text, width: item.ordered ? 22 : 14, color: c.foregroundMuted }}>{item.marker}</Text>
                    <Text selectable style={{ ...text, flex: 1 }}>
                      <Inline spans={item.inlines} theme={theme} t={t} />
                    </Text>
                  </View>
                ))}
              </View>
            );
          case "table":
            return <Table key={i} block={block} theme={theme} t={t} />;
          default:
            return <Fragment key={i} />;
        }
      })}
    </>
  );
}

/** Renders a (possibly still streaming) Markdown answer. */
export const Markdown = memo(function Markdown({ source, theme, cursor }: { source: string; theme: PluginTheme; cursor?: boolean }) {
  const blocks = useMemo(() => parseMarkdown(source), [source]);
  const t = useTypography();
  return (
    <View style={{ gap: 8 }}>
      <Blocks blocks={blocks} theme={theme} t={t} />
      {cursor ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: t.content }}>▍</Text> : null}
    </View>
  );
});
