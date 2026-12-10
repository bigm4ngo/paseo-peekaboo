<p align="center"><img src="assets/icon.png" width="96" alt="Peekaboo icon"></p>

<h1 align="center">Peekaboo</h1>

<p align="center">A <a href="https://paseo.sh">Paseo</a> plugin that keeps the GUI apps, browsers and <code>xdg-open</code> tabs your agents open off your desktop, with a live toggle to peek at them.</p>

![The Peekaboo panel showing an agent's hidden display](assets/panel.png)

Coding agents open windows: headed Playwright runs, Electron apps, a browser tab to check a page, a game they are testing. On your desktop, those windows steal focus, cover your work and play sound. Peekaboo gives each agent its own hidden X display instead. The agent runs GUI apps normally, and you look in only when you want to.

- **Hidden by default.** Every interactive agent gets a private display. Its windows, browsers and `xdg-open` tabs open there, not on your screen.
- **Peek any time.** Flip the composer toggle, use the panel, the Command Center or `/peekaboo` to show the display, and hide it again. The agent and its apps keep running either way.
- **Silent while hidden.** An agent's apps are muted while its display is hidden, and unmuted while you peek. No extra audio devices appear in your sound settings.
- **Throwaway browser profiles.** URLs the agent opens never land in your own browser or profile.
- **See what's running.** The agent panel lists the apps connected to the display and takes screenshots of it.

## Requirements

- Linux.
- Paseo 0.18.1 or later, with plugins enabled on the daemon.
- **Default backend (Xwayland):** KDE Plasma on Wayland, and Xwayland 23.1 or later. KWin scripting hides the display's window.
- **Xvfb backend** (any desktop): `Xvfb`, plus `x11vnc` and a VNC viewer (`vncviewer`, `krdc`, `gvncviewer` or `remmina`) to peek in a window. The panel viewer needs neither.
- **Optional:** ImageMagick `import` for screenshots and the live panel view, `pactl` for muting hidden displays, and `ss` (iproute) for the app list.

On Fedora:

```bash
sudo dnf install xorg-x11-server-Xwayland ImageMagick pulseaudio-utils iproute
# Xvfb backend only:
sudo dnf install xorg-x11-server-Xvfb x11vnc tigervnc
```

The settings screen lists every tool it looks for and whether it was found.

## Install

From the Paseo plugin directory, once listed: open **Paseo Cafe** and search for Peekaboo.

From Git:

```bash
paseo plugin add git:bigm4ngo/paseo-peekaboo
```

Agents that are already open move into a display on their next prompt.

## Use

| Where | What it does |
| --- | --- |
| Composer toggle (eye icon) | Peek at or hide this agent's display. In a new-agent draft, it sets whether the agent starts hidden. |
| **Peekaboo** agent panel | Status, apps on the display, Peek / Hide, Screenshot, Restart display. |
| Command Center | Peek or hide this agent, show its status, restart its display, peek at or hide all displays. |
| `/peekaboo on\|off\|status\|restart` | The same from the composer. With no argument, it toggles. |

![The Peekaboo toggle in the composer](assets/composer-toggle.png)

![Peekaboo actions in the Command Center](assets/command-center.png)

### Settings

Under **Settings → Plugins → Peekaboo**:

- **Hide new agents' displays**: on by default. Turn it off to have new agents start peeking.
- **Backend**: Xwayland (window hidden by KWin) or Xvfb (offscreen, peek over VNC).
- **Peek viewer**: a window on your desktop, or a live view inside the agent panel.
- **Virtual display resolution**: 1280x800 by default; applies to new or restarted displays.

![Peekaboo settings](assets/settings.png)

## How it works

When an agent opens, Peekaboo's `agent.open.before` hook starts a display for it and adds this to the agent's environment:

- `DISPLAY=:N`, plus `GDK_BACKEND=x11`, `QT_QPA_PLATFORM=xcb`, `MOZ_ENABLE_WAYLAND=0`, `ELECTRON_OZONE_PLATFORM_HINT=x11` and `SDL_VIDEODRIVER=x11`. `WAYLAND_DISPLAY` points at a socket that does not exist, so toolkits fall back to X11.
- `PULSE_PROP` and `PIPEWIRE_PROPS`, which tag the apps' audio streams with the display number.
- A shim directory at the front of `PATH`. It wraps `xdg-open`, `google-chrome`, `chromium` and `firefox` to use a throwaway profile, and leaves alone any caller that passes its own profile, such as Playwright.

**Xwayland backend:** the display is a rootful Xwayland window. Before the window first appears, a KWin script minimizes it and keeps it off the taskbar, pager and task switcher. Peek un-minimizes and raises it. Hidden apps still render at full speed: `requestAnimationFrame` holds 60 fps.

**Xvfb backend:** the display is fully offscreen. Peek starts `x11vnc` on localhost and opens your VNC viewer.

**Audio:** a `pactl subscribe` watcher mutes every tagged stream whose display is hidden, and unmutes it when you peek. The tags also set `state.restore-props=false`, so WirePlumber does not save that mute under the app's name. Without it, your own Chrome would start muted next time.

**Cleanup:** archiving or closing an agent stops its display and the apps in it, and deletes its browser profile. So does disabling or reloading the plugin.

## Limitations

- Linux only. The default backend needs KDE Plasma on Wayland. On other desktops, use the Xvfb backend.
- Apps that hand work to an already running instance over D-Bus (some KDE and GNOME apps), or that open through `gio open` or `kde-open`, can still appear on your desktop. Wayland-only apps cannot start inside the display.
- Only apps started with the agent's environment are muted. Apps that play through ALSA directly are not. A new stream can be heard for a split second before it is muted.
- Closing the Xwayland window by hand ends that display and its apps.
- Displays accept local connections without an X authority cookie. They do not listen on TCP.

## Development

```bash
git clone https://github.com/bigm4ngo/paseo-peekaboo
cd paseo-peekaboo
npm install
npm run typecheck
npm test
paseo plugin install "$PWD"
paseo plugin reload paseo-peekaboo   # after each change
paseo plugin logs paseo-peekaboo
```

## License

[MIT](LICENSE)
