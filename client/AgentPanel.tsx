import {
  type PluginAgentPanelProps,
  usePaseo,
  useRpc,
  useSubscription,
} from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Image, Pressable, Text, View } from "react-native";
import {
  type PeekabooStatus,
  processesRpc,
  restartRpc,
  screenshotRpc,
  setVisibleRpc,
  statusSubscription,
} from "../shared/contracts";
import { setPeek } from "./peek";

export function useStatus() {
  const [status, setStatus] = useState<PeekabooStatus | null>(null);
  const subscription = useSubscription(statusSubscription, {}, setStatus);
  return { status, error: subscription.status === "error" ? subscription.error.message : null };
}

export function Btn({ theme, label, onPress, primary, disabled }: {
  theme: PluginAgentPanelProps["theme"];
  label: string;
  onPress(): void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: primary ? theme.colors.accent : theme.colors.border,
        backgroundColor: primary ? theme.colors.accent : theme.colors.surface1,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text style={{ color: primary ? theme.colors.accentForeground : theme.colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function PeekabooPanel({ theme, layout, params }: PluginAgentPanelProps) {
  const { agentId } = params;
  const paseo = usePaseo();
  const { status, error: statusError } = useStatus();
  const d = status?.displays.find((display) => display.agentId === agentId);
  const running = Boolean(d?.running);

  const setVisible = useRpc(setVisibleRpc);
  const toggle = useMutation({ mutationFn: (visible: boolean) => setPeek(paseo, setVisible, agentId, visible) });
  const restart = useMutation({ mutationFn: useRpc(restartRpc) });

  const listProcesses = useRpc(processesRpc);
  const processes = useQuery({
    queryKey: ["peekaboo", "processes", agentId],
    queryFn: () => listProcesses({ agentId }),
    enabled: running,
    refetchInterval: 3_000,
  });

  const [snapshot, setSnapshot] = useState(false);
  const live = running && Boolean(d?.visible) && d?.viewer === "panel";
  const takeScreenshot = useRpc(screenshotRpc);
  const shot = useQuery({
    queryKey: ["peekaboo", "screenshot", agentId],
    queryFn: () => takeScreenshot({ agentId }),
    enabled: running && (live || snapshot),
    refetchInterval: live ? 1_000 : false,
  });

  const [w, h] = (d?.size ?? "16x10").split("x").map(Number);
  const muted = { color: theme.colors.foregroundMuted, fontSize: 13 };
  const text = { color: theme.colors.foreground, fontSize: 14 };
  const problem = toggle.error ?? restart.error ?? shot.error ?? processes.error;
  const missing = status?.diagnostics.filter((item) => !item.ok) ?? [];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 14 }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ ...text, fontSize: 17, fontWeight: "600" }}>Peekaboo</Text>
        {!d ? (
          <Text style={muted}>
            {statusError ?? (status ? "No virtual display yet. It starts the next time this agent opens (send it a prompt)." : "Loading…")}
          </Text>
        ) : (
          <Text style={muted}>
            Display :{d.display} · {d.backend} · {d.size} ·{" "}
            <Text style={{ color: !running ? theme.colors.statusDanger : d.visible ? theme.colors.statusWarning : theme.colors.statusSuccess }}>
              {!running ? "stopped" : d.visible ? (d.viewer === "panel" ? "peeking here" : "peeking (window)") : "hidden"}
            </Text>
          </Text>
        )}
        {d?.error ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{d.error}</Text> : null}
        {problem ? <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{problem.message}</Text> : null}
      </View>

      {d ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Btn theme={theme} primary label={d.visible ? "Hide" : "Peek"} disabled={!running || toggle.isPending} onPress={() => toggle.mutate(!d.visible)} />
          <Btn
            theme={theme}
            label="Screenshot"
            disabled={!running}
            onPress={() => {
              setSnapshot(true);
              void shot.refetch();
            }}
          />
          <Btn theme={theme} label={restart.isPending ? "Restarting…" : "Restart display"} disabled={restart.isPending} onPress={() => restart.mutate({ agentId })} />
        </View>
      ) : null}

      {shot.data && (live || snapshot) ? (
        <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 6, overflow: "hidden" }}>
          <Image
            accessibilityLabel={`Virtual display :${d?.display}`}
            source={{ uri: shot.data.dataUri }}
            style={{ width: "100%", aspectRatio: w / h || 1.6 }}
            resizeMode="contain"
          />
        </View>
      ) : null}

      {d ? (
        <View style={{ gap: 4 }}>
          <Text style={{ ...text, fontWeight: "600" }}>Apps on this display</Text>
          {!processes.data?.processes.length ? (
            <Text style={muted}>{running ? "None connected." : "Display not running."}</Text>
          ) : (
            processes.data.processes.map((p) => (
              <Text key={p.pid} style={text}>
                {p.command} <Text style={muted}>pid {p.pid}</Text>
              </Text>
            ))
          )}
        </View>
      ) : null}

      {missing.length ? (
        <View style={{ gap: 4 }}>
          <Text style={{ ...text, fontWeight: "600" }}>Missing optional tools</Text>
          {missing.map((item) => (
            <Text key={item.name} style={muted}>
              {item.name}: {item.note}
            </Text>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
