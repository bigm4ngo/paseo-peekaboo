import { execCommand, spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { ChildProcess } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { z } from "zod";
import type { DisplayInfo, PeekabooStatus, peekabooSettings } from "../shared/contracts";

export type Settings = z.output<typeof peekabooSettings.schema>;

interface Display {
  agentId: string;
  n: number;
  backend: Settings["backend"];
  viewer: Settings["viewer"];
  size: string;
  visible: boolean;
  error: string | null;
  server: ChildProcess | null;
  vnc: ChildProcess | null;
  vncViewer: ChildProcess | null;
  /** pactl module ids: the display's silent sink, and its loopback to the speakers while peeking. */
  sinkModule: string | null;
  loopModule: string | null;
  /** Serializes start/stop/show/hide so KWin script loads never interleave. */
  queue: Promise<unknown>;
}

export const stateDir = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "paseo-peekaboo");
export const profileDir = (agentId: string) => join(stateDir, "profiles", agentId.replace(/[^\w.-]/g, "_"));

export function which(name: string): string | null {
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    const file = join(dir, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {}
  }
  return null;
}

export const firstOf = (names: string[]) => names.find((name) => which(name)) ?? null;
export const BROWSERS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "firefox"];
const VNC_VIEWERS = ["vncviewer", "krdc", "gvncviewer", "remmina"];

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function gdbus(...args: string[]) {
  const { stdout } = await execCommand("gdbus", ["call", "--session", "--dest", "org.kde.KWin", ...args], {
    timeout: 5_000,
  });
  return stdout;
}

// KWin loads, but silently never runs, a script whose name was unloaded a moment earlier, so
// each load gets a fresh name. shortcut: a crashed plugin leaves its scripts loaded until KWin
// restarts; they only match "Xwayland on :N" captions, so fix it if a reused :N fights them.
const loadedScripts = new Map<number, string>();
const runToken = Date.now().toString(36);
let scriptSeq = 0;

/** Hides or shows the rootful Xwayland window of display `n`, now and whenever it (re)appears. */
async function kwinSetHidden(n: number, hidden: boolean) {
  const name = `peekaboo-${n}-${runToken}-${++scriptSeq}`;
  const file = join(stateDir, `peekaboo-${n}.js`);
  writeFileSync(
    file,
    `const CAP = "Xwayland on :${n}", HIDE = ${hidden};
function apply(w) {
  if (w.caption !== CAP) return;
  w.skipTaskbar = HIDE; w.skipPager = HIDE; w.skipSwitcher = HIDE; w.minimized = HIDE;
  if (HIDE) return;
  if (workspace.raiseWindow) workspace.raiseWindow(w);
  workspace.activeWindow = w;
}
workspace.windowList().forEach(apply);
workspace.windowAdded.connect(w => { apply(w); w.captionChanged.connect(() => apply(w)); });
`,
  );
  const out = await gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.loadScript", file, name);
  const id = Number(/-?\d+/.exec(out)?.[0] ?? -1);
  if (id < 0) throw new Error(`KWin refused the Peekaboo script: ${out.trim()}`);
  await gdbus("--object-path", `/Scripting/Script${id}`, "--method", "org.kde.kwin.Script.run");
  // Drop the previous script only now, so there is no moment with no rule for the window.
  await kwinUnload(n);
  loadedScripts.set(n, name);
}

async function kwinUnload(n: number) {
  const name = loadedScripts.get(n);
  if (!name) return;
  loadedScripts.delete(n);
  await gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.unloadScript", name).catch(() => undefined);
}

function portOpen(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port }, () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

export const sinkName = (n: number) => `peekaboo_${n}`;

async function pactl(...args: string[]) {
  return (await execCommand("pactl", args, { timeout: 5_000 })).stdout.trim();
}

/** Modules left by a previous run of the plugin (crash, daemon restart) belong to displays that are gone. */
async function unloadStaleAudio() {
  if (!which("pactl")) return;
  const modules = await pactl("list", "short", "modules").catch(() => "");
  for (const line of modules.split("\n")) {
    if (line.includes("peekaboo_")) await pactl("unload-module", line.split("\t")[0]).catch(() => undefined);
  }
}

/** The X display number a process runs on, read from its environment. */
export function displayOf(environ: string): number | null {
  const match = /(?:^|\0)DISPLAY=:(\d+)(?:\.\d+)?(?:\0|$)/.exec(environ);
  return match ? Number(match[1]) : null;
}

function stop(child: ChildProcess | null) {
  if (child && child.exitCode === null) return terminateProcess(child, "SIGTERM").catch(() => undefined);
}

export class DisplayManager {
  private displays = new Map<string, Display>();
  private listeners = new Set<(status: PeekabooStatus) => void>();
  private diagnostics: PeekabooStatus["diagnostics"] = [];

  private audioReady = unloadStaleAudio();
  private audioWatch: ChildProcess | null = null;
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor() {
    mkdirSync(stateDir, { recursive: true });
    this.watchAudio();
  }

  // PULSE_SINK only reaches apps started with the new env; a long-lived agent process (or an app
  // that sets DISPLAY itself) bypasses it. So also move every stream whose process is on one of
  // our displays, whatever its env says.
  private watchAudio() {
    if (!which("pactl")) return;
    const watch = spawnProcess("pactl", ["subscribe"], { stdio: "pipe" });
    this.audioWatch = watch;
    watch.stdout.on("data", (chunk: Buffer) => {
      if (/'(new|change)' on sink-input/.test(String(chunk))) this.scheduleSweep();
    });
    watch.on("exit", () => {
      if (this.audioWatch === watch) setTimeout(() => this.audioWatch === watch && this.watchAudio(), 2_000);
    });
    this.scheduleSweep();
  }

  private scheduleSweep() {
    if (this.sweepTimer) return;
    this.sweepTimer = setTimeout(() => {
      this.sweepTimer = null;
      void this.sweepAudio().catch((error) => console.error("[peekaboo] audio sweep:", error instanceof Error ? error.message : error));
    }, 50);
  }

  private async sweepAudio() {
    const sinks = new Map<number, string>(); // display -> sink name, for displays with a silent sink
    for (const d of this.displays.values()) if (d.sinkModule) sinks.set(d.n, sinkName(d.n));
    if (!sinks.size) return;
    const sinkIds = new Map<string, number>(
      (JSON.parse(await pactl("-f", "json", "list", "short", "sinks")) as { index: number; name: string }[]).map((s) => [s.name, s.index]),
    );
    const inputs = JSON.parse(await pactl("-f", "json", "list", "sink-inputs")) as {
      index: number;
      sink: number;
      properties: Record<string, string>;
    }[];
    for (const input of inputs) {
      const pid = input.properties["application.process.id"];
      if (!pid) continue;
      let environ: string;
      try {
        environ = readFileSync(`/proc/${pid}/environ`, "latin1");
      } catch {
        continue; // exited, or another user's process
      }
      const n = displayOf(environ);
      const target = n === null ? undefined : sinks.get(n);
      if (target && sinkIds.get(target) !== input.sink) {
        await pactl("move-sink-input", String(input.index), target).catch(() => undefined);
      }
    }
  }

  get(agentId: string) {
    return this.displays.get(agentId);
  }

  status(): PeekabooStatus {
    const displays = [...this.displays.values()].map(
      (d): DisplayInfo => ({
        agentId: d.agentId,
        display: d.n,
        backend: d.backend,
        viewer: d.viewer,
        size: d.size,
        running: d.server?.exitCode === null,
        visible: d.visible,
        error: d.error,
      }),
    );
    return { displays, diagnostics: this.diagnostics };
  }

  onStatus(listener: (status: PeekabooStatus) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const status = this.status();
    for (const listener of this.listeners) listener(status);
  }

  async refreshDiagnostics() {
    const tool = (name: string, why: string, alternatives = [name]) => {
      const found = firstOf(alternatives);
      return { name, ok: Boolean(found), note: found ? `${found}` : `missing: ${why}` };
    };
    const kwin = await gdbus("--object-path", "/Scripting", "--method", "org.kde.kwin.Scripting.isScriptLoaded", "peekaboo-probe")
      .then(() => ({ name: "KWin scripting", ok: true, note: "org.kde.KWin /Scripting reachable" }))
      .catch((error: Error) => ({
        name: "KWin scripting",
        ok: false,
        note: `needed to hide the Xwayland backend's window (${error.message.split("\n")[0]})`,
      }));
    this.diagnostics = [
      tool("Xwayland", "xwayland backend (dnf install xorg-x11-server-Xwayland)"),
      kwin,
      {
        name: "Host Wayland session",
        ok: Boolean(process.env.WAYLAND_DISPLAY),
        note: process.env.WAYLAND_DISPLAY ?? "WAYLAND_DISPLAY unset in the daemon; xwayland backend cannot start",
      },
      tool("Xvfb", "xvfb backend (dnf install xorg-x11-server-Xvfb)"),
      tool("x11vnc", "xvfb backend window viewer (dnf install x11vnc)"),
      tool("VNC viewer", "xvfb backend window viewer (dnf install tigervnc, or krdc)", VNC_VIEWERS),
      tool("import", "screenshots and the panel live view (dnf install ImageMagick)"),
      tool("Browser", "xdg-open shim (Chrome, Chromium or Firefox)", BROWSERS),
      tool("pactl", "audio isolation: without it, apps in the display play through your speakers (dnf install pulseaudio-utils)"),
      tool("ss", "listing X clients in the panel (dnf install iproute)"),
    ];
    this.emit();
  }

  private run<T>(d: Display, task: () => Promise<T>): Promise<T> {
    const next = d.queue.then(task, task);
    d.queue = next.catch(() => undefined);
    return next;
  }

  private freeDisplayNumber() {
    const used = new Set([...this.displays.values()].map((d) => d.n));
    for (let n = 90; n < 400; n++) {
      if (!used.has(n) && !existsSync(`/tmp/.X11-unix/X${n}`) && !existsSync(`/tmp/.X${n}-lock`)) return n;
    }
    throw new Error("No free X display number between :90 and :399");
  }

  /** Returns the agent's display, starting it if it is not running. Never throws: errors land in `error`. */
  async ensure(agentId: string, settings: Settings, visible: boolean): Promise<Display> {
    let d = this.displays.get(agentId);
    if (!d) {
      d = {
        agentId,
        n: this.freeDisplayNumber(),
        backend: settings.backend,
        viewer: settings.viewer,
        size: settings.resolution,
        visible,
        error: null,
        server: null,
        vnc: null,
        vncViewer: null,
        sinkModule: null,
        loopModule: null,
        queue: Promise.resolve(),
      };
      this.displays.set(agentId, d);
    }
    if (d.server?.exitCode !== null) await this.run(d, () => this.startServer(d!)).catch(() => undefined);
    return d;
  }

  private async startServer(d: Display) {
    d.error = null;
    try {
      const xwayland = d.backend === "xwayland";
      const command = xwayland ? "Xwayland" : "Xvfb";
      if (!which(command)) throw new Error(`${command} is not installed`);
      await this.syncAudio(d); // the silent sink must exist before any app starts
      // Hide (or show) the window before it maps, so a hidden display never flashes on screen.
      if (xwayland) await kwinSetHidden(d.n, !(d.visible && d.viewer === "window"));
      const args = xwayland
        ? [`:${d.n}`, "-geometry", d.size, "-noreset", "-nolisten", "tcp", "-displayfd", "3"]
        : [`:${d.n}`, "-screen", "0", `${d.size}x24`, "-noreset", "-nolisten", "tcp", "-displayfd", "3"];
      const server = spawnProcess(command, args, { stdio: ["ignore", "ignore", "pipe", "pipe"] });
      d.server = server;
      let stderr = "";
      server.stderr?.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-2000)));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${command} did not start in 10s`)), 10_000);
        (server.stdio[3] as NodeJS.ReadableStream | null)?.once("data", () => {
          clearTimeout(timer);
          resolve();
        });
        server.once("error", reject);
        server.once("exit", (code) => {
          clearTimeout(timer);
          reject(new Error(`${command} exited (${code}): ${stderr.trim().split("\n").slice(-3).join(" ")}`));
        });
      });
      server.once("exit", (code, signal) => {
        if (d.server !== server) return; // stopped on purpose
        d.error = `${command} exited (${code ?? signal}); its apps are gone. Restart the display.`;
        void stop(d.vncViewer);
        void stop(d.vnc);
        this.emit();
      });
      if (!xwayland && d.visible) await this.applyVisible(d);
    } catch (error) {
      d.error = error instanceof Error ? error.message : String(error);
      await stop(d.server);
      throw error;
    } finally {
      this.emit();
    }
  }

  private async stopServer(d: Display) {
    const server = d.server;
    d.server = null;
    await Promise.all([
      stop(d.vncViewer),
      stop(d.vnc),
      stop(server),
      d.backend === "xwayland" ? kwinUnload(d.n) : null,
      ...[d.loopModule, d.sinkModule].map((m) => m && pactl("unload-module", m).catch(() => undefined)),
    ]);
    d.vnc = d.vncViewer = null;
    d.sinkModule = d.loopModule = null;
  }

  /** Apps play into a silent sink; a loopback to the default output exists only while peeking. */
  private async syncAudio(d: Display) {
    await this.audioReady;
    if (!which("pactl")) return;
    try {
      if (!d.sinkModule) {
        d.sinkModule = await pactl("load-module", "module-null-sink", `sink_name=${sinkName(d.n)}`, `sink_properties=device.description=Peekaboo_display_${d.n}`);
        this.scheduleSweep();
      }
      if (d.visible && !d.loopModule) {
        d.loopModule = await pactl("load-module", "module-loopback", `source=${sinkName(d.n)}.monitor`, "latency_msec=60");
      } else if (!d.visible && d.loopModule) {
        const loop = d.loopModule;
        d.loopModule = null;
        await pactl("unload-module", loop);
      }
    } catch (error) {
      console.error(`[peekaboo] audio for :${d.n}:`, error instanceof Error ? error.message : error);
    }
  }

  private async applyVisible(d: Display) {
    if (d.server?.exitCode !== null) return;
    await this.syncAudio(d);
    const peekWindow = d.visible && d.viewer === "window";
    if (d.backend === "xwayland") return kwinSetHidden(d.n, !peekWindow);
    if (!peekWindow) {
      await Promise.all([stop(d.vncViewer), stop(d.vnc)]);
      d.vnc = d.vncViewer = null;
      return;
    }
    if (d.vncViewer?.exitCode === null) return;
    const viewer = firstOf(VNC_VIEWERS);
    if (!which("x11vnc") || !viewer) {
      throw new Error("Peek window on the xvfb backend needs x11vnc and a VNC viewer. Install them or use the panel viewer.");
    }
    const port = 5900 + d.n;
    if (d.vnc?.exitCode !== null) {
      d.vnc = spawnProcess("x11vnc", ["-display", `:${d.n}`, "-localhost", "-rfbport", `${port}`, "-forever", "-shared", "-nopw", "-quiet"], {
        stdio: "ignore",
      });
      for (let i = 0; i < 50 && !(await portOpen(port)); i++) await delay(100);
    }
    const target = { vncviewer: `127.0.0.1::${port}`, krdc: `vnc://127.0.0.1:${port}`, gvncviewer: `127.0.0.1:${d.n}`, remmina: `vnc://127.0.0.1:${port}` };
    const proc = spawnProcess(viewer, [target[viewer as keyof typeof target]], { stdio: "ignore" });
    d.vncViewer = proc;
    proc.once("exit", () => {
      if (d.vncViewer !== proc) return;
      // The user closed the viewer window: treat it as Peek off.
      d.vncViewer = null;
      d.visible = false;
      this.emit();
    });
  }

  async setVisible(agentId: string, visible: boolean | undefined) {
    const d = this.displays.get(agentId);
    if (!d) return visible ?? false;
    return this.run(d, async () => {
      d.visible = visible ?? !d.visible;
      try {
        await this.applyVisible(d);
      } finally {
        this.emit();
      }
      return d.visible;
    });
  }

  async restart(agentId: string, settings: Settings) {
    const d = this.displays.get(agentId);
    if (!d) throw new Error("This agent has no Peekaboo display yet. It starts when the agent opens.");
    await this.refreshDiagnostics();
    await this.run(d, async () => {
      await this.stopServer(d);
      Object.assign(d, { backend: settings.backend, viewer: settings.viewer, size: settings.resolution });
      await this.startServer(d);
    });
  }

  async remove(agentId: string) {
    const d = this.displays.get(agentId);
    if (!d) return;
    this.displays.delete(agentId);
    await this.run(d, () => this.stopServer(d));
    rmSync(profileDir(agentId), { recursive: true, force: true });
    this.emit();
  }

  async removeAll() {
    const watch = this.audioWatch;
    this.audioWatch = null;
    if (this.sweepTimer) clearTimeout(this.sweepTimer);
    await stop(watch);
    await Promise.all([...this.displays.keys()].map((id) => this.remove(id)));
  }

  async screenshot(agentId: string) {
    const d = this.displays.get(agentId);
    if (!d || d.server?.exitCode !== null) throw new Error("The display is not running");
    const { stdout } = await execCommand("import", ["-display", `:${d.n}`, "-window", "root", "-quality", "70", "jpg:-"], {
      encoding: "base64",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 10_000,
    });
    return `data:image/jpeg;base64,${stdout}`;
  }

  /** The X clients connected to the display: each X server socket's peer is the client's socket. */
  async processes(agentId: string) {
    const d = this.displays.get(agentId);
    if (!d || d.server?.exitCode !== null) return [];
    const { stdout } = await execCommand("ss", ["-xpn"], { maxBuffer: 16 * 1024 * 1024, timeout: 5_000 });
    const owner = new Map<string, string>();
    const peers: string[] = [];
    for (const line of stdout.split("\n")) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 8) continue;
      owner.set(cols[5], cols.slice(8).join(" "));
      if (cols[4].endsWith(`/tmp/.X11-unix/X${d.n}`)) peers.push(cols[7]);
    }
    const found = new Map<number, string>();
    for (const peer of peers) {
      for (const [, name, pid] of (owner.get(peer) ?? "").matchAll(/\("([^"]+)",pid=(\d+)/g)) {
        found.set(Number(pid), name);
      }
    }
    return [...found].map(([pid, command]) => ({ pid, command })).sort((a, b) => a.pid - b.pid);
  }
}
