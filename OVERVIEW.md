Peekaboo gives each agent its own virtual X display. GUI apps, headed browsers, Playwright runs, Electron windows and `xdg-open` tabs that the agent launches open there instead of on your desktop. A toggle lets you peek at the display and hide it again without stopping the agent or its apps.

## How it works

When an agent opens, Peekaboo starts a display for it and launches the agent with `DISPLAY` pointing at that display. It also sets the X11 toolkit variables (`GDK_BACKEND`, `QT_QPA_PLATFORM`, `MOZ_ENABLE_WAYLAND`, `ELECTRON_OZONE_PLATFORM_HINT`) and points `WAYLAND_DISPLAY` at a socket that does not exist, so apps use X11.

Sound is isolated too. Each display gets a silent PipeWire/PulseAudio sink, and the agent's `PULSE_SINK` and `PIPEWIRE_NODE` point at it. While you peek, a loopback plays that sink through your default output. When you hide the display, the loopback is removed. Peekaboo also watches new audio streams and moves any stream whose process runs on one of its displays into that display's sink, so apps launched without the new environment stay silent too.

A shim directory goes first on the agent's `PATH`. Its `xdg-open`, `google-chrome`, `chromium` and `firefox` wrappers open URLs in a throwaway browser profile inside the agent's display, never in your own browser. The agent is told that Peekaboo is active, so it can run headed tests normally.

There are two backends:

- **Xwayland** (default): a rootful Xwayland window. A KWin script minimizes the window and keeps it out of the taskbar, pager and task switcher before it is first shown. Peek un-minimizes the window and Hide minimizes it again. Apps keep rendering at full frame rate while the window is hidden.
- **Xvfb**: a fully offscreen X server. Peek starts `x11vnc` on localhost and opens a VNC viewer. Hide closes both.

With the **panel** viewer, Peek instead streams screenshots of the display into the agent's Peekaboo panel.

## Setup

- Linux only. The Xwayland backend needs KDE Plasma on Wayland (KWin scripting over D-Bus) and Xwayland 23.1 or later.
- The Xvfb backend needs `Xvfb`, plus `x11vnc` and a VNC viewer (`vncviewer`, `krdc`, `gvncviewer` or `remmina`) for the window viewer.
- Screenshots and the live panel view need ImageMagick `import`. The list of apps uses `ss` from iproute.
- The settings screen and the agent panel list any tool that is missing.
- Requires Paseo 0.18.1 or later.

## Data access and permissions

- Peekaboo makes no network requests and sends nothing off the machine. Display screenshots go only to your Paseo app, over its existing connection to the daemon.
- Every interactive agent on the host gets a display and the environment above. Background helper agents are left alone. Peekaboo appends a short note to each agent's system prompt saying that GUI apps run in a private display.
- The daemon runs these local programs: `Xwayland` or `Xvfb`, `gdbus` (to load and unload KWin scripts), `pactl` (to create sinks and loopbacks and to move streams), `import` (for screenshots), `ss` (to list X clients), and, on the Xvfb backend, `x11vnc` and a VNC viewer.
- To route audio, Peekaboo reads the `DISPLAY` variable from `/proc/<pid>/environ` of each process that starts an audio stream.
- It writes KWin scripts, shim scripts and per-agent browser profiles under `$XDG_RUNTIME_DIR/paseo-peekaboo`. An agent's profile is deleted when its display stops.
- Nothing is downloaded or installed at runtime.

## Controls

- A Peekaboo toggle in the composer. In a draft, it sets whether the new agent starts hidden or peeking.
- The **Peekaboo** agent panel shows the display's status and the X clients connected to it, with Peek, Hide, Screenshot and Restart.
- Command Center items: peek or hide this agent's display, show its status, restart it, and peek at or hide all displays.
- `/peekaboo on|off|status|restart` in an agent composer. With no argument, it toggles.
- Settings: whether new agents start hidden, the resolution, the backend and the viewer.

## Limits

- Each display, and every app in it, stops when the agent closes or is archived, when Peekaboo is disabled or reloaded, and when you restart the display.
- Closing the Xwayland window by hand ends that display.
- Apps that hand work to an already running instance over D-Bus (some KDE apps), or that are opened through `gio open` or `kde-open`, can still appear on your desktop. Wayland-only apps cannot start inside the display.
- Displays accept local connections without an X authority cookie and do not listen on TCP.
- Apps that play through ALSA directly, without PipeWire's PulseAudio layer, are not silenced. A stream can be heard for a moment before it is moved.
- Agents that were already open before you installed Peekaboo move into a display on their next prompt.
