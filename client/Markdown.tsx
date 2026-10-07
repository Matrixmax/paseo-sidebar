import type { PluginTheme } from "@getpaseo/plugin";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { copyText, ScrollView } from "@getpaseo/plugin/client/react-native";
import { Fragment, memo, useMemo, useState } from "react";
import { Platform, Pressable, Text, type TextStyle, View } from "react-native";
import { type Align, type Block, type InlineSpan, parseMarkdown, plainText } from "../shared/markdown";

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "ui-monospace, SFMono-Regular, Menlo, monospace",
});

const FONT = 13;
const LINE = 19;
const HEADING_SIZE = [0, 17, 15.5, 14.5, 13.5, 13, 13];

function Inline({ spans, theme, base }: { spans: readonly InlineSpan[]; theme: PluginTheme; base?: TextStyle }) {
  const c = theme.colors;
  return (
    <>
      {spans.map((span, i) => {
        const style: TextStyle = {};
        if (span.bold) style.fontWeight = "700";
        if (span.italic) style.fontStyle = "italic";
        if (span.strike) style.textDecorationLine = "line-through";
        if (span.code) {
          style.fontFamily = MONO;
          style.fontSize = (base?.fontSize ?? FONT) - 1;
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

function CodeBlock({ text, lang, theme }: { text: string; lang: string; theme: PluginTheme }) {
  const c = theme.colors;
  const [copied, setCopied] = useState(false);
  return (
    <View style={{ borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface1 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", paddingHorizontal: 8, paddingTop: 4 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: 10 }}>{lang}</Text>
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
          <Text style={{ color: c.foregroundMuted, fontSize: 10 }}>{copied ? "Copied" : "Copy"}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 8, paddingTop: 2 }}>
        <Text selectable style={{ color: c.foreground, fontFamily: MONO, fontSize: 12, lineHeight: 17 }}>
          {text}
        </Text>
      </ScrollView>
    </View>
  );
}

/** Rough display width of a string in 12px text: CJK is about twice as wide as Latin. */
function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += /[\u1100-\uffff]/.test(ch) ? 12.5 : 7;
  return width;
}

const MIN_COL = 48;
const MAX_COL = 300;

function Table({
  block,
  theme,
}: {
  block: Extract<Block, { type: "table" }>;
  theme: PluginTheme;
}) {
  const c = theme.colors;
  const widths = useMemo(
    () =>
      block.header.map((head, col) => {
        const longest = Math.max(textWidth(plainText(head)), ...block.rows.map((row) => textWidth(plainText(row[col] ?? []))));
        return Math.round(Math.min(MAX_COL, Math.max(MIN_COL, longest + 18)));
      }),
    [block],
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
            fontSize: 12,
            lineHeight: 17,
            fontWeight: header ? "700" : "400",
            textAlign: align ?? "left",
          }}
        >
          <Inline spans={spans} theme={theme} base={{ fontSize: 12 }} />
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

function Blocks({ blocks, theme }: { blocks: readonly Block[]; theme: PluginTheme }) {
  const c = theme.colors;
  const text: TextStyle = { color: c.foreground, fontSize: FONT, lineHeight: LINE };
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.type) {
          case "heading":
            return (
              <Text
                key={i}
                selectable
                style={{ ...text, fontSize: HEADING_SIZE[block.level], lineHeight: HEADING_SIZE[block.level] + 6, fontWeight: "700" }}
              >
                <Inline spans={block.inlines} theme={theme} />
              </Text>
            );
          case "paragraph":
            return (
              <Text key={i} selectable style={text}>
                <Inline spans={block.inlines} theme={theme} />
              </Text>
            );
          case "code":
            return <CodeBlock key={i} text={block.text} lang={block.lang} theme={theme} />;
          case "hr":
            return <View key={i} style={{ height: 1, backgroundColor: c.border, marginVertical: 2 }} />;
          case "quote":
            return (
              <View key={i} style={{ borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10, gap: 6, opacity: 0.85 }}>
                <Blocks blocks={block.blocks} theme={theme} />
              </View>
            );
          case "list":
            return (
              <View key={i} style={{ gap: 3 }}>
                {block.items.map((item, j) => (
                  <View key={j} style={{ flexDirection: "row", paddingLeft: item.depth * 14 }}>
                    <Text style={{ ...text, width: item.ordered ? 22 : 14, color: c.foregroundMuted }}>{item.marker}</Text>
                    <Text selectable style={{ ...text, flex: 1 }}>
                      <Inline spans={item.inlines} theme={theme} />
                    </Text>
                  </View>
                ))}
              </View>
            );
          case "table":
            return <Table key={i} block={block} theme={theme} />;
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
  return (
    <View style={{ gap: 8 }}>
      <Blocks blocks={blocks} theme={theme} />
      {cursor ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: FONT }}>▍</Text> : null}
    </View>
  );
});
