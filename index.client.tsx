import type { PluginAgentCommandContext, PluginClientContext, PluginGlobalCommandContext } from "@getpaseo/plugin/client";
import { PeekabooPanel } from "./client/AgentPanel";
import { setPeek } from "./client/peek";
import { PeekToggle } from "./client/PeekToggle";
import { SettingsPanel } from "./client/SettingsPanel";
import { restartRpc, setVisibleRpc, statusSubscription, VISIBLE_KEY } from "./shared/contracts";

const PANEL = "peekaboo";

export default function contribute(client: PluginClientContext) {
  const lifetime = new AbortController();
  const peek = (ctx: PluginGlobalCommandContext | PluginAgentCommandContext, agentId: string, visible?: boolean) =>
    setPeek(ctx.paseo, (input) => ctx.rpc(setVisibleRpc, input), agentId, visible);

  // Peek all / Hide all act on the agents that currently have a display.
  let agentsWithDisplays: string[] = [];
  const stopStatus = client.subscribe(statusSubscription, {}, (status) => {
    agentsWithDisplays = status.displays.map((d) => d.agentId);
  });
  const peekAll = (visible: boolean) => async (ctx: PluginGlobalCommandContext) => {
    await Promise.all(agentsWithDisplays.map((id) => peek(ctx, id, visible)));
  };

  // The composer Toggle only writes agent metadata. Forward its changes to the daemon.
  const seen = new Map<string, unknown>();
  void client.paseo.agents
    .list({ subscribe: {}, signal: lifetime.signal })
    .then(({ subscription }) => {
      subscription.subscribe({
        snapshot: ({ entries }) => {
          for (const { agent } of entries) seen.set(agent.id, agent.metadata?.[VISIBLE_KEY]);
        },
        update: (message) => {
          if (message.type !== "agent_update") return;
          const update = message.payload;
          if (update.kind !== "upsert") return void seen.delete(update.agentId);
          const { id, metadata } = update.agent;
          const value = metadata?.[VISIBLE_KEY];
          const changed = seen.has(id) && seen.get(id) !== value;
          seen.set(id, value);
          if (changed && typeof value === "boolean") {
            client.rpc(setVisibleRpc, { agentId: id, visible: value }).catch((error) => console.error("[peekaboo]", error));
          }
        },
      });
      lifetime.signal.addEventListener("abort", () => void subscription.release(), { once: true });
    })
    .catch((error) => {
      if (!lifetime.signal.aborted) console.error("[peekaboo] agent observation failed", error);
    });

  const removers = [
    client.addComposerItem({ id: "peek-toggle", Component: PeekToggle }),
    client.addAgentPanel({ id: PANEL, title: "Peekaboo", icon: "Eye", Component: PeekabooPanel }),
    client.addSettingsScreen({ id: "settings", title: "Peekaboo", icon: "EyeOff", Component: SettingsPanel }),
    client.addCommandCenterItem({
      id: "toggle",
      title: "Peekaboo: Peek / hide this agent's display",
      icon: "Eye",
      keywords: ["peekaboo", "peek", "hide", "display", "virtual"],
      context: "agent",
      onSelect: (ctx) => void peek(ctx, ctx.agent.id),
    }),
    client.addCommandCenterItem({
      id: "panel",
      title: "Peekaboo: Show display status",
      icon: "Monitor",
      keywords: ["peekaboo", "status", "screenshot", "processes"],
      context: "agent",
      onSelect: (ctx) => ctx.openPanel(PANEL),
    }),
    client.addCommandCenterItem({
      id: "restart",
      title: "Peekaboo: Restart this agent's virtual display",
      icon: "RotateCcw",
      keywords: ["peekaboo", "restart", "display"],
      context: "agent",
      onSelect: (ctx) => void ctx.rpc(restartRpc, { agentId: ctx.agent.id }),
    }),
    client.addCommandCenterItem({
      id: "peek-all",
      title: "Peekaboo: Peek at all agent displays",
      icon: "Eye",
      keywords: ["peekaboo", "show", "all"],
      context: "global",
      onSelect: peekAll(true),
    }),
    client.addCommandCenterItem({
      id: "hide-all",
      title: "Peekaboo: Hide all agent displays",
      icon: "EyeOff",
      keywords: ["peekaboo", "hide", "all"],
      context: "global",
      onSelect: peekAll(false),
    }),
    client.addSlashCommand({
      name: "peekaboo",
      description: "Peek at, hide, inspect or restart this agent's virtual display",
      argumentHint: "[on|off|status|restart]",
      context: "agent",
      async onSubmit(ctx) {
        const arg = ctx.args.toLowerCase();
        if (arg === "status") return ctx.openPanel(PANEL);
        if (arg === "restart") return void (await ctx.rpc(restartRpc, { agentId: ctx.agent.id }));
        await peek(ctx, ctx.agent.id, arg === "on" ? true : arg === "off" ? false : undefined);
      },
    }),
  ];

  return () => {
    lifetime.abort();
    stopStatus();
    for (const remove of removers) remove();
  };
}
