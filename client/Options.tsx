import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { Modal, TextInput } from "@getpaseo/plugin/client/react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { type BtwOptions, THINKING_LEVELS, type ThinkingLevel } from "../shared/model";
import { optionsRpc, setOptionsRpc } from "../shared/rpc";

const SAME = "Same as agent";
const MAX_LIST = 80;

function shortModel(id: string | null): string {
  if (!id) return "?";
  const parts = id.split("/");
  return parts[parts.length - 1];
}

export function useOptions(agentId: string) {
  const get = useRpc(optionsRpc);
  return useQuery({
    queryKey: ["btw", "options", agentId],
    queryFn: () => get({ agentId }),
    staleTime: 60_000,
  });
}

/** Header chip showing the side-answer model / thinking; opens the picker. */
export function OptionsChip({ agentId, theme }: { agentId: string; theme: PluginTheme }) {
  const c = theme.colors;
  const [open, setOpen] = useState(false);
  const options = useOptions(agentId);
  const data = options.data;
  const model = data?.model ?? data?.agentModel ?? null;
  const thinking = data?.thinking ?? data?.agentThinking ?? null;
  const label = data ? `${shortModel(model)}${thinking ? ` · ${thinking}` : ""}` : "Model…";
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Side-answer model and thinking"
        onPress={() => setOpen(true)}
        style={{
          maxWidth: 200,
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: c.border,
        }}
      >
        <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 12 }}>
          {label} ▾
        </Text>
      </Pressable>
      <Modal title="Side-answer model" open={open} onOpenChange={setOpen}>
        <Modal.Content>
          {open ? <Picker agentId={agentId} theme={theme} data={data ?? null} onDone={() => setOpen(false)} /> : null}
        </Modal.Content>
      </Modal>
    </>
  );
}

function Picker({
  agentId,
  theme,
  data,
  onDone,
}: {
  agentId: string;
  theme: PluginTheme;
  data: BtwOptions | null;
  onDone: () => void;
}) {
  const c = theme.colors;
  const queryClient = useQueryClient();
  const get = useRpc(optionsRpc);
  const save = useRpc(setOptionsRpc);
  const [model, setModel] = useState<string | null>(data?.model ?? null);
  const [thinking, setThinking] = useState<ThinkingLevel | null>(data?.thinking ?? null);
  const [search, setSearch] = useState("");

  const refresh = useMutation({
    mutationFn: () => get({ agentId, refresh: true }),
    onSuccess: (next) => queryClient.setQueryData(["btw", "options", agentId], next),
  });
  const current = refresh.data ?? data;

  const commit = useMutation({
    mutationFn: () => save({ model, thinking }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["btw", "options"] });
      onDone();
    },
  });

  const models = useMemo(() => {
    const all = current?.models ?? [];
    const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
    return all.filter((m) => terms.every((t) => m.id.toLowerCase().includes(t)));
  }, [current, search]);

  const row = (key: string, title: string, subtitle: string | null, selected: boolean, onPress: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 6,
        backgroundColor: selected ? c.surface2 : "transparent",
      }}
    >
      <Text numberOfLines={1} style={{ color: c.foreground, fontSize: 13, fontWeight: selected ? "600" : "400" }}>
        {selected ? "✓ " : "   "}
        {title}
      </Text>
      {subtitle ? (
        <Text numberOfLines={1} style={{ color: c.foregroundMuted, fontSize: 11, paddingLeft: 14 }}>
          {subtitle}
        </Text>
      ) : null}
    </Pressable>
  );

  const chip = (value: ThinkingLevel | null, text: string) => {
    const selected = thinking === value;
    return (
      <Pressable
        key={text}
        accessibilityRole="button"
        onPress={() => setThinking(value)}
        style={{
          paddingHorizontal: 9,
          paddingVertical: 4,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: selected ? c.accent : c.border,
          backgroundColor: selected ? c.accent : "transparent",
        }}
      >
        <Text style={{ color: selected ? c.accentForeground : c.foreground, fontSize: 12 }}>{text}</Text>
      </Pressable>
    );
  };

  const muted = { color: c.foregroundMuted, fontSize: 11 } as const;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Thinking</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {chip(null, current?.agentThinking ? `${SAME} (${current.agentThinking})` : SAME)}
          {THINKING_LEVELS.map((level) => chip(level, level))}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: c.foreground, fontSize: 13, fontWeight: "600" }}>Model</Text>
          <Pressable accessibilityRole="button" onPress={() => refresh.mutate()} disabled={refresh.isPending}>
            <Text style={muted}>{refresh.isPending ? "Refreshing…" : "Refresh list"}</Text>
          </Pressable>
        </View>
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search models…"
          placeholderTextColor={c.foregroundMuted}
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: c.border,
            backgroundColor: c.surface1,
            color: c.foreground,
            paddingHorizontal: 10,
            paddingVertical: 7,
            fontSize: 13,
          }}
        />
        <View style={{ gap: 1 }}>
          {row("__same", SAME, current?.agentModel ?? "Pi's default model for non-Pi agents", model === null, () => setModel(null))}
          {models.slice(0, MAX_LIST).map((m) =>
            row(m.id, m.id, m.reasoning ? null : "no thinking", model === m.id, () => setModel(m.id)),
          )}
          {models.length > MAX_LIST ? <Text style={muted}>{models.length - MAX_LIST} more, refine the search</Text> : null}
          {model && !(current?.models ?? []).some((m) => m.id === model)
            ? row(model, model, "saved, not in the current list", true, () => {})
            : null}
          {current?.modelsError ? <Text style={{ ...muted, color: c.statusWarning }}>{current.modelsError}</Text> : null}
        </View>
      </View>

      <Text style={muted}>Saved to ~/.paseo/btw-pi.json. Applies from the next side question.</Text>
      {commit.error ? <Text style={{ color: c.statusDanger, fontSize: 12 }}>{commit.error.message}</Text> : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          onPress={onDone}
          style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: c.border }}
        >
          <Text style={{ color: c.foreground, fontSize: 13 }}>Cancel</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => commit.mutate()}
          disabled={commit.isPending}
          style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8, backgroundColor: c.accent }}
        >
          <Text style={{ color: c.accentForeground, fontSize: 13, fontWeight: "600" }}>
            {commit.isPending ? "Saving…" : "Save"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
