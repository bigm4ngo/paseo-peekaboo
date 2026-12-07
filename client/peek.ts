import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import { VISIBLE_KEY } from "../shared/contracts";

type SetVisible = (input: { agentId: string; visible?: boolean }) => Promise<{ visible: boolean }>;

/** Applies Peek on the daemon, then records it on the agent so every composer Toggle follows. */
export async function setPeek(paseo: PluginPaseoApi, setVisible: SetVisible, agentId: string, visible?: boolean) {
  const result = await setVisible({ agentId, visible });
  await paseo.agents.ref(agentId).setMetadata({ [VISIBLE_KEY]: result.visible });
  return result.visible;
}
