import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Agent metadata key that holds the Peek state, so the composer Toggle can read and write it. */
export const VISIBLE_KEY = "peekaboo.visible";

export const peekabooSettings = defineSettings({
  id: "peekaboo",
  scope: "host",
  version: 1,
  schema: z.object({
    autoHide: z.boolean().default(true),
    resolution: z
      .string()
      .regex(/^\d{3,5}x\d{3,5}$/)
      .default("1280x800"),
    backend: z.enum(["xwayland", "xvfb"]).default("xwayland"),
    viewer: z.enum(["window", "panel"]).default("window"),
  }),
});

const displaySchema = z.object({
  agentId: z.string(),
  display: z.number(),
  backend: z.enum(["xwayland", "xvfb"]),
  viewer: z.enum(["window", "panel"]),
  size: z.string(),
  running: z.boolean(),
  visible: z.boolean(),
  error: z.string().nullable(),
});
export type DisplayInfo = z.infer<typeof displaySchema>;

const statusSchema = z.object({
  displays: z.array(displaySchema),
  diagnostics: z.array(z.object({ name: z.string(), ok: z.boolean(), note: z.string() })),
});
export type PeekabooStatus = z.infer<typeof statusSchema>;

export const statusSubscription = defineSubscription({
  name: "peekaboo.status",
  input: z.object({}),
  event: statusSchema,
});

/** `visible` omitted toggles. Returns the resulting state. */
export const setVisibleRpc = defineRpc({
  name: "peekaboo.set-visible",
  input: z.object({ agentId: z.string(), visible: z.boolean().optional() }),
  output: z.object({ visible: z.boolean() }),
});

export const restartRpc = defineRpc({
  name: "peekaboo.restart",
  input: z.object({ agentId: z.string() }),
  output: z.object({ ok: z.boolean() }),
});

export const screenshotRpc = defineRpc({
  name: "peekaboo.screenshot",
  input: z.object({ agentId: z.string() }),
  output: z.object({ dataUri: z.string() }),
});

export const processesRpc = defineRpc({
  name: "peekaboo.processes",
  input: z.object({ agentId: z.string() }),
  output: z.object({ processes: z.array(z.object({ pid: z.number(), command: z.string() })) }),
});
