import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { SidechatOptions, SidechatModel, ThinkingLevel, ThinkingOption } from "../shared/model";
import { THINKING_LEVELS } from "../shared/model";
import { type SidechatQuote, quotePreview } from "../shared/quote";
import { optionsRpc, setOptionsRpc } from "../shared/rpc";
import { shouldSubmitForKey, usePaseoSendShortcut } from "./send-shortcut";
import { lineFor, rel, useTypography } from "./typography";

type Menu = "model" | "thinking" | null;

function lineCount(text: string): string {
  const n = text.split("\n").length;
  return n > 1 ? `${n} lines` : `${text.length} chars`;
}

/** react-native-web adds `hovered` to Pressable state; native platforms don't. */
function isHovered(state: unknown): boolean {
  return !!(state as { hovered?: boolean }).hovered;
}

const SEARCH_THRESHOLD = 8;

function useOptions(agentId: string) {
  const get = useRpc(optionsRpc);
  return useQuery({
    queryKey: ["sidechat", "options", agentId],
    queryFn: () => get({ agentId }),
    staleTime: 60_000,
  });
}

function asLevel(id: string | null | undefined): ThinkingLevel | null {
  return id && (THINKING_LEVELS as readonly string[]).includes(id) ? (id as ThinkingLevel) : null;
}

function labelFor(models: readonly SidechatModel[], id: string | null): string {
  if (!id) return "Model";
  return models.find((m) => m.id === id)?.label ?? id.split("/").pop() ?? id;
}

/**
 * The sidechat-thread composer, laid out like Paseo's own: a rounded card with the input on top and a
 * toolbar below (model, thinking, send/stop). Model and thinking apply from the next question.
 */
export function Composer({
  agentId,
  theme,
  compact,
  draft,
  onChangeDraft,
  quotes,
  quoteRevision,
  onRemoveQuote,
  placeholder,
  busy,
  sending,
  onSubmit,
  onStop,
}: {
  agentId: string;
  theme: PluginTheme;
  compact: boolean;
  draft: string;
  onChangeDraft: (text: string) => void;
  quotes: readonly SidechatQuote[];
  quoteRevision: number;
  onRemoveQuote: (id: string) => void;
  placeholder: string;
  busy: boolean;
  sending: boolean;
  onSubmit: () => void;
  onStop: () => void;
}) {
  const c = theme.colors;
  const ty = useTypography();
  const sendShortcut = usePaseoSendShortcut();
  const [menu, setMenu] = useState<Menu>(null);
  const [focused, setFocused] = useState(false);
  const options = useOptions(agentId);
  const data = options.data ?? null;
  const queryClient = useQueryClient();
  const save = useRpc(setOptionsRpc);
  const get = useRpc(optionsRpc);
  const refresh = async () => {
    const next = await get({ agentId, refresh: true });
    queryClient.setQueryData(["sidechat", "options", agentId], next);
  };

  const models = data?.models ?? [];
  const effectiveModelId = data?.model ?? data?.agentModel ?? null;
  const effectiveModel = models.find((m) => m.id === effectiveModelId) ?? null;
  const thinkingOptions: ThinkingOption[] = effectiveModel ? effectiveModel.thinkingOptions : [];
  const effectiveThinking = data?.thinking ?? asLevel(data?.agentThinking) ?? asLevel(effectiveModel?.defaultThinking);
  const thinkingLabel =
    thinkingOptions.find((t) => t.id === effectiveThinking)?.label ?? (effectiveThinking ? effectiveThinking : "Thinking");
  const sendHint = sendShortcut === "mod-enter" ? "⌘+Enter: send" : "Enter: send";

  const update = useMutation({
    mutationFn: (patch: { model: string | null; thinking: ThinkingLevel | null }) => save({ agentId, ...patch }),
    onMutate: (patch) => {
      // Optimistic, like the native picker.
      queryClient.setQueryData<SidechatOptions>(["sidechat", "options", agentId], (prev) =>
        prev ? { ...prev, model: patch.model, thinking: patch.thinking } : prev,
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["sidechat", "options"] }),
  });

  const pickModel = (id: string | null) => {
    setMenu(null);
    // Drop a saved thinking level the new model doesn't offer.
    const next = id ? models.find((m) => m.id === id) : models.find((m) => m.id === data?.agentModel);
    const keep = data?.thinking && (!next || next.thinkingOptions.some((t) => t.id === data.thinking)) ? data.thinking : null;
    update.mutate({ model: id, thinking: keep });
  };
  const pickThinking = (id: ThinkingLevel | null) => {
    setMenu(null);
    update.mutate({ model: data?.model ?? null, thinking: id });
  };

  const canSend = (!!draft.trim() || quotes.length > 0) && !sending && !busy;
  const input = useRef<{ focus(): void } | null>(null);
  // "在侧边聊天中提问" from the selection bar: put the cursor in the box, ready to type the question.
  useEffect(() => {
    if (quoteRevision) setTimeout(() => input.current?.focus(), 50);
  }, [quoteRevision]);

  const pill = (key: Exclude<Menu, null>, icon: string, label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={key === "model" ? "Sidechat-answer model" : "Thinking level"}
      onPress={() => setMenu(menu === key ? null : key)}
      style={(state) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        flexShrink: 1,
        minWidth: 0,
        paddingHorizontal: 7,
        paddingVertical: 5,
        borderRadius: 7,
        backgroundColor: isHovered(state) || menu === key ? c.surface2 : "transparent",
      })}
    >
      <Icon name={icon} size={14} color={c.foregroundMuted} />
      <Text numberOfLines={1} style={{ color: c.foreground, fontSize: rel(ty.ui, -1), flexShrink: 1 }}>
        {label}
      </Text>
      <Icon name="ChevronDown" size={13} color={c.foregroundMuted} />
    </Pressable>
  );

  return (
    <View style={{ padding: compact ? 8 : 10, zIndex: 10 }}>
      {menu ? (
        <>
          {/* Tap outside closes the menu. */}
          <Pressable
            accessibilityLabel="Close menu"
            onPress={() => setMenu(null)}
            style={{ position: "absolute", left: -2000, right: -2000, top: -4000, bottom: -2000 }}
          />
          <View
            style={{
              position: "absolute",
              left: compact ? 8 : 10,
              right: compact ? 8 : 10,
              bottom: "100%",
              marginBottom: -4,
              maxHeight: 340,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: c.border,
              backgroundColor: c.surface0,
              paddingVertical: 4,
              shadowColor: "#000",
              shadowOpacity: 0.12,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 4 },
              elevation: 8,
            }}
          >
            {menu === "model" ? (
              <ModelMenu
                theme={theme}
                data={data}
                loading={options.isLoading}
                selected={data?.model ?? null}
                onPick={pickModel}
                onRefresh={() => void refresh().catch(() => {})}
              />
            ) : (
              <ThinkingMenu
                theme={theme}
                options={thinkingOptions}
                agentThinking={data?.agentThinking ?? null}
                selected={data?.thinking ?? null}
                onPick={pickThinking}
              />
            )}
          </View>
        </>
      ) : null}

      <View
        style={{
          borderRadius: 14,
          borderWidth: 1,
          borderColor: focused ? c.foregroundMuted : c.border,
          backgroundColor: c.surface1,
          paddingTop: 10,
          paddingBottom: 6,
          paddingHorizontal: 6,
          gap: 6,
        }}
      >
        {quotes.length ? (
          <View style={{ gap: 4, paddingHorizontal: 4 }}>
            {quotes.map((quote) => (
              <View
                key={quote.id}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 8,
                  paddingRight: 4,
                  paddingVertical: 4,
                  borderRadius: 7,
                  borderLeftWidth: 2,
                  borderLeftColor: c.foregroundMuted,
                  backgroundColor: c.surface2,
                }}
              >
                <Icon name="Quote" size={12} color={c.foregroundMuted} />
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: c.foregroundMuted, fontSize: rel(ty.ui, -2) }}>
                  {quotePreview(quote.text, 120)}
                </Text>
                <Text style={{ color: c.foregroundMuted, fontSize: rel(ty.ui, -3) }}>{lineCount(quote.text)}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove quote"
                  onPress={() => onRemoveQuote(quote.id)}
                  style={(state) => ({
                    padding: 3,
                    borderRadius: 5,
                    backgroundColor: isHovered(state) ? c.surface1 : "transparent",
                  })}
                >
                  <Icon name="X" size={12} color={c.foregroundMuted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        <TextInput
          ref={input as never}
          value={draft}
          onChangeText={onChangeDraft}
          placeholder={quotes.length ? `Ask about the selection… (${sendHint})` : `${placeholder} (${sendHint})`}
          placeholderTextColor={c.foregroundMuted}
          multiline
          autoFocus
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyPress={(e) => {
            const native = e.nativeEvent as { key?: string; shiftKey?: boolean; isComposing?: boolean };
            const keyEvent = e.nativeEvent as typeof native & { metaKey?: boolean; ctrlKey?: boolean };
            if (Platform.OS === "web" && shouldSubmitForKey(keyEvent, sendShortcut) && canSend) {
              (e as unknown as { preventDefault?: () => void }).preventDefault?.();
              onSubmit();
            }
          }}
          style={[
            {
              minHeight: 40,
              maxHeight: 160,
              paddingHorizontal: 6,
              paddingVertical: 0,
              color: c.foreground,
              fontSize: ty.ui,
              lineHeight: lineFor(ty.ui),
              textAlignVertical: "top",
            },
            Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
          ]}
        />

        <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, flex: 1, minWidth: 0 }}>
            {pill("model", "Box", data ? labelFor(models, effectiveModelId) : "Model")}
            {thinkingOptions.length ? pill("thinking", "Brain", thinkingLabel) : null}
          </View>
          {busy ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop"
              onPress={onStop}
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.statusDanger,
              }}
            >
              <View style={{ width: 10, height: 10, borderRadius: 2, backgroundColor: "#fff" }} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ask"
              disabled={!canSend}
              onPress={onSubmit}
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: canSend ? c.foreground : c.surface2,
              }}
            >
              <Icon name="ArrowUp" size={16} color={canSend ? c.surface0 : c.foregroundMuted} />
            </Pressable>
          )}
        </View>
      </View>
      {update.error ? <Text style={{ color: c.statusDanger, fontSize: rel(ty.ui, -3), marginTop: 4 }}>{update.error.message}</Text> : null}
    </View>
  );
}

function MenuItem({
  theme,
  title,
  subtitle,
  selected,
  onPress,
}: {
  theme: PluginTheme;
  title: string;
  subtitle?: string | null;
  selected: boolean;
  onPress: () => void;
}) {
  const c = theme.colors;
  const ty = useTypography();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={(state) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginHorizontal: 4,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 7,
        backgroundColor: isHovered(state) ? c.surface2 : "transparent",
      })}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: c.foreground, fontSize: rel(ty.ui, -1) }}>
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: rel(ty.ui, -3) }}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {selected ? <Icon name="Check" size={14} color={c.foreground} /> : null}
    </Pressable>
  );
}

function SectionLabel({ theme, children }: { theme: PluginTheme; children: string }) {
  const ty = useTypography();
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: rel(ty.ui, -3), paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2 }}>
      {children}
    </Text>
  );
}

function ModelMenu({
  theme,
  data,
  loading,
  selected,
  onPick,
  onRefresh,
}: {
  theme: PluginTheme;
  data: SidechatOptions | null;
  loading: boolean;
  selected: string | null;
  onPick: (id: string | null) => void;
  onRefresh: () => void;
}) {
  const c = theme.colors;
  const ty = useTypography();
  const [search, setSearch] = useState("");
  const models = data?.models ?? [];
  const filtered = useMemo(() => {
    const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
    return models.filter((m) => terms.every((t) => `${m.label} ${m.id}`.toLowerCase().includes(t)));
  }, [models, search]);
  const agentLabel = data?.agentModel ? labelFor(models, data.agentModel) : null;

  return (
    <View style={{ maxHeight: 330 }}>
      {models.length > SEARCH_THRESHOLD ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            marginHorizontal: 8,
            marginTop: 4,
            marginBottom: 4,
            paddingHorizontal: 8,
            borderRadius: 7,
            backgroundColor: c.surface1,
          }}
        >
          <Icon name="Search" size={13} color={c.foregroundMuted} />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search models"
            placeholderTextColor={c.foregroundMuted}
            autoFocus
            style={[
              { flex: 1, paddingVertical: 6, color: c.foreground, fontSize: rel(ty.ui, -1) },
              Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null,
            ]}
          />
        </View>
      ) : null}
      <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
        {!search ? (
          <MenuItem
            theme={theme}
            title="Same as agent"
            subtitle={agentLabel ?? (data?.provider ? `${data.provider} default model` : "Main agent model")}
            selected={selected === null}
            onPress={() => onPick(null)}
          />
        ) : null}
        {filtered.length ? <SectionLabel theme={theme}>{data?.provider ? `${data.provider} models` : "Remote models"}</SectionLabel> : null}
        {filtered.map((m) => (
          <MenuItem key={m.id} theme={theme} title={m.label} subtitle={m.label === m.id ? null : m.id} selected={selected === m.id} onPress={() => onPick(m.id)} />
        ))}
        {loading ? <SectionLabel theme={theme}>Loading models…</SectionLabel> : null}
        {!loading && !filtered.length && search ? <SectionLabel theme={theme}>No matching models</SectionLabel> : null}
        {data?.modelsError ? (
          <Text style={{ color: c.statusWarning, fontSize: rel(ty.ui, -3), paddingHorizontal: 12, paddingVertical: 4 }}>{data.modelsError}</Text>
        ) : null}
      </ScrollView>
      <Pressable accessibilityRole="button" onPress={onRefresh} style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: rel(ty.ui, -3) }}>Refresh models</Text>
      </Pressable>
    </View>
  );
}

function ThinkingMenu({
  theme,
  options,
  agentThinking,
  selected,
  onPick,
}: {
  theme: PluginTheme;
  options: readonly ThinkingOption[];
  agentThinking: string | null;
  selected: string | null;
  onPick: (id: ThinkingLevel | null) => void;
}) {
  const agentLabel = options.find((o) => o.id === agentThinking)?.label ?? agentThinking;
  return (
    <ScrollView style={{ flexGrow: 0 }}>
      <MenuItem
        theme={theme}
        title="Same as agent"
        subtitle={agentLabel ?? null}
        selected={selected === null}
        onPress={() => onPick(null)}
      />
      {options.map((o) => {
        const level = asLevel(o.id);
        return level ? (
          <MenuItem key={o.id} theme={theme} title={o.label} selected={selected === o.id} onPress={() => onPick(level)} />
        ) : null;
      })}
    </ScrollView>
  );
}
