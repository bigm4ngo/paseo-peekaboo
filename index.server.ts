import type { PluginServerContext } from "@getpaseo/plugin/server";
import { join } from "node:path";
import { BROWSERS, DisplayManager, firstOf, profileDir, type Settings, sinkName } from "./server/displays";
import { binDir, writeShims } from "./server/shims";
import {
  peekabooSettings,
  processesRpc,
  restartRpc,
  screenshotRpc,
  setVisibleRpc,
  statusSubscription,
  VISIBLE_KEY,
} from "./shared/contracts";

const DEFAULTS: Settings = peekabooSettings.schema.parse({});

export default function contribute(server: PluginServerContext) {
  const displays = new DisplayManager();
  const settings = server.registerSettings(peekabooSettings);
  const readSettings = async () => {
    const state = await settings.read();
    return state.status === "ready" ? state.values : DEFAULTS;
  };
  writeShims();
  void displays.refreshDiagnostics();

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose !== "interactive" || request.background) return undefined;
    const values = await readSettings();
    const saved = request.metadata?.[VISIBLE_KEY];
    const d = await displays.ensure(request.agentId, values, typeof saved === "boolean" ? saved : !values.autoHide);
    const browser = firstOf(BROWSERS) ?? "firefox";
    const path = request.env.PATH ?? process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin";
    return {
      ...request,
      // Even if the display failed to start, point at it: a GUI app should fail, not pop up on the desktop.
      env: {
        ...request.env,
        DISPLAY: `:${d.n}`,
        WAYLAND_DISPLAY: "peekaboo-no-wayland", // no such socket: toolkits fall back to X11
        XDG_SESSION_TYPE: "x11",
        GDK_BACKEND: "x11",
        QT_QPA_PLATFORM: "xcb",
        MOZ_ENABLE_WAYLAND: "0",
        ELECTRON_OZONE_PLATFORM_HINT: "x11",
        SDL_VIDEODRIVER: "x11",
        // Sound goes to the display's silent sink, and reaches the speakers only while peeking.
        PULSE_SINK: sinkName(d.n),
        PIPEWIRE_NODE: sinkName(d.n),
        PATH: `${binDir}:${path}`,
        BROWSER: join(binDir, "xdg-open"),
        PEEKABOO_BROWSER: browser.replace(/^.*\//, ""),
        PEEKABOO_PROFILE: profileDir(request.agentId),
      },
      appendSystemPrompt: [
        ...(request.appendSystemPrompt ?? []),
        `Peekaboo is active: GUI apps, browsers and xdg-open URLs you launch open in a private virtual X display (DISPLAY=:${d.n}), not on the user's screen. ` +
          "Run headed browsers, Playwright/Puppeteer in headed mode, Electron and other GUI apps normally; you do not need headless mode to avoid disturbing the user. " +
          "The user can peek at the display whenever they like. Wayland is unavailable to you, so apps use X11." +
          (d.error ? ` The display failed to start (${d.error}); GUI apps will fail until the user restarts it from the Peekaboo panel.` : ""),
      ],
    };
  });

  const forget = async ({ agent }: { agent: { id: string } }) => {
    await displays.remove(agent.id);
  };
  server.addHook("agent.close.after", forget);
  server.addHook("agent.archive.after", forget);

  server.handle(statusSubscription, (_input, { push, signal }) => {
    void push(displays.status());
    const off = displays.onStatus((status) => void push(status).catch(() => undefined));
    signal.addEventListener("abort", off, { once: true });
  });
  server.handle(setVisibleRpc, async ({ agentId, visible }) => ({
    visible: await displays.setVisible(agentId, visible),
  }));
  server.handle(restartRpc, async ({ agentId }) => {
    await displays.restart(agentId, await readSettings());
    return { ok: true };
  });
  server.handle(screenshotRpc, async ({ agentId }) => ({ dataUri: await displays.screenshot(agentId) }));
  server.handle(processesRpc, async ({ agentId }) => ({ processes: await displays.processes(agentId) }));

  return () => displays.removeAll();
}
