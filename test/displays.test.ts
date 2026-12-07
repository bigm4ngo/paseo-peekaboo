import assert from "node:assert/strict";
import { test } from "node:test";
import { displayOf } from "../server/displays.ts";

test("displayOf reads DISPLAY from a /proc environ blob", () => {
  assert.equal(displayOf("HOME=/h\0DISPLAY=:90\0PATH=/bin"), 90);
  assert.equal(displayOf("DISPLAY=:91.0\0"), 91);
  assert.equal(displayOf("XDISPLAY=:5\0WAYLAND_DISPLAY=wayland-0"), null);
  assert.equal(displayOf("DISPLAY=localhost:10.0"), null);
});
