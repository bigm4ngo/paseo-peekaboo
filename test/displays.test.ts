import assert from "node:assert/strict";
import { test } from "node:test";
import { audioEnv, muteChanges, type SinkInput } from "../server/displays.ts";

const input = (index: number, mute: boolean, display?: string): SinkInput => ({
  index,
  mute,
  properties: display === undefined ? { "application.name": "Google Chrome" } : { "peekaboo.display": display },
});

test("muteChanges mutes hidden displays, unmutes peeked ones, ignores everything else", () => {
  const hidden = new Map([[90, true], [91, false]]);
  assert.deepEqual(
    muteChanges([input(1, false, "90"), input(2, true, "91"), input(3, true, "90"), input(4, false), input(5, false, "77")], hidden),
    [[1, true], [2, false]],
  );
});

test("audioEnv tags streams and opts them out of WirePlumber's saved state", () => {
  const env = audioEnv(90);
  assert.match(env.PULSE_PROP, /^peekaboo\.display=90 state\.restore-props=false state\.restore-target=false$/);
  assert.match(env.PIPEWIRE_PROPS, /peekaboo\.display=90/);
});
