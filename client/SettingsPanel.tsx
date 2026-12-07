import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import {
  Loading,
  ScrollView,
  SettingsAction,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View } from "react-native";
import { peekabooSettings } from "../shared/contracts";
import { useStatus } from "./AgentPanel";

const RESOLUTION = /^\d{3,5}x\d{3,5}$/;

export function SettingsPanel({ theme, layout }: PluginSurfaceProps) {
  const state = useSettings(peekabooSettings);
  const { status } = useStatus();
  const [resolution, setResolution] = useState<string | null>(null);

  if (state.status === "loading") return <Loading />;
  if (state.status !== "ready") {
    return (
      <View style={{ padding: 16, gap: 8 }}>
        <Text style={{ color: theme.colors.statusDanger }}>{state.error}</Text>
        <SettingsAction label="Reset Peekaboo settings" actionLabel="Reset" onPress={() => void state.reset()} />
      </View>
    );
  }
  const values = state.values;
  const save = (patch: Partial<typeof values>) => void state.save({ ...values, ...patch }, state.revision);
  const draft = resolution ?? values.resolution;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 16 }}
    >
      <SettingsSection title="Defaults">
        <SettingsSwitch
          label="Hide new agents' displays"
          hint="Off: new agents start peeking. Each agent's composer toggle overrides this."
          value={values.autoHide}
          onValueChange={(autoHide) => save({ autoHide })}
        />
        <SettingsSelect
          label="Backend"
          hint="Used for displays started (or restarted) after the change."
          value={values.backend}
          options={[
            { label: "Xwayland window hidden by KWin", value: "xwayland" },
            { label: "Xvfb (offscreen) + x11vnc", value: "xvfb" },
          ]}
          onValueChange={(backend) => save({ backend })}
        />
        <SettingsSelect
          label="Peek viewer"
          value={values.viewer}
          options={[
            { label: "Window on the desktop", value: "window" },
            { label: "Live view in the agent panel", value: "panel" },
          ]}
          onValueChange={(viewer) => save({ viewer })}
        />
        <SettingsInput
          label="Virtual display resolution"
          hint="WIDTHxHEIGHT, applied to new or restarted displays."
          initialValue={values.resolution}
          placeholder="1280x800"
          onChangeText={setResolution}
          error={RESOLUTION.test(draft) ? null : "Use WIDTHxHEIGHT, for example 1920x1080"}
        />
        <SettingsAction
          label="Apply resolution"
          actionLabel="Save"
          disabled={!RESOLUTION.test(draft) || draft === values.resolution}
          onPress={() => save({ resolution: draft })}
        />
      </SettingsSection>

      <SettingsSection title="Diagnostics">
        {(status?.diagnostics ?? []).map((item) => (
          <SettingsRow key={item.name} label={item.name} hint={item.note}>
            <Text style={{ color: item.ok ? theme.colors.statusSuccess : theme.colors.statusWarning }}>
              {item.ok ? "Found" : "Missing"}
            </Text>
          </SettingsRow>
        ))}
      </SettingsSection>
    </ScrollView>
  );
}
