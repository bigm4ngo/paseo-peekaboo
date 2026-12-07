import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "./displays";

export const binDir = join(stateDir, "bin");

// One script under several names. It drops its own directory from PATH, then runs the real
// program with DISPLAY etc. inherited from the agent, so windows land in the virtual display.
const SHIM = `#!/bin/sh
# Peekaboo shim: keeps browsers an agent opens inside its virtual display, in a throwaway profile.
shim_dir=$(cd "$(dirname "$0")" && pwd)
PATH=$(printf '%s' "$PATH" | tr ':' '\\n' | grep -vxF "$shim_dir" | paste -sd: -)
export PATH
name=$(basename "$0")
profile=\${PEEKABOO_PROFILE:-\${XDG_RUNTIME_DIR:-/tmp}/paseo-peekaboo/profiles/default}

browser() {
  b=$1; shift
  case "$b" in
    firefox)
      case " $* " in *" -P "*|*" -profile "*|*" --profile "*) exec firefox "$@";; esac
      mkdir -p "$profile/firefox"
      exec firefox --profile "$profile/firefox" "$@";;
    *)
      case " $* " in *--user-data-dir*) exec "$b" "$@";; esac
      exec "$b" --user-data-dir="$profile/$b" --no-first-run --no-default-browser-check "$@";;
  esac
}

if [ "$name" = xdg-open ]; then
  case "$1" in
    http://*|https://*|about:*|file://*.htm|file://*.html|*.htm|*.html) browser "\${PEEKABOO_BROWSER:-firefox}" "$1";;
  esac
  # Anything else: the generic handler execs the app directly, inheriting DISPLAY.
  XDG_CURRENT_DESKTOP=X-Generic exec xdg-open "$@"
fi
browser "$name" "$@"
`;

export const SHIM_NAMES = ["xdg-open", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "firefox"];

export function writeShims() {
  mkdirSync(binDir, { recursive: true });
  for (const name of SHIM_NAMES) writeFileSync(join(binDir, name), SHIM, { mode: 0o755 });
}
