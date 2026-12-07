import { useComposer, useSettings } from "@getpaseo/plugin/client";
import { Toggle } from "@getpaseo/plugin/client/ui";
import { peekabooSettings, VISIBLE_KEY } from "../shared/contracts";

/**
 * Writes agent metadata only. In a draft the new agent starts with it; on a running agent the
 * client watcher in index.client.tsx forwards the change to the daemon.
 */
export function PeekToggle() {
  const composer = useComposer();
  const settings = useSettings(peekabooSettings);
  const saved = composer.agent.metadata[VISIBLE_KEY];
  const autoHide = settings.status === "ready" ? settings.values.autoHide : true;
  const value = typeof saved === "boolean" ? saved : !autoHide;
  return (
    <Toggle
      title={value ? "Peekaboo: peeking" : "Peekaboo: hidden"}
      icon={value ? "Eye" : "EyeOff"}
      value={value}
      onValueChange={({ value: next }) => composer.setMetadata({ [VISIBLE_KEY]: next })}
    />
  );
}
