import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** A full agent ID: no leading dash, no whitespace, nothing a CLI could read as a flag. */
export const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
export const agentIdSchema = z.string().regex(AGENT_ID);

export const renameRpc = defineRpc({
  name: "tab-title.rename",
  input: z.object({ agentId: agentIdSchema, force: z.boolean().optional() }).strict(),
  output: z.object({ title: z.string().nullable() }),
});

/** Where the server would find an API key. Never the key itself. */
export const keyStatusRpc = defineRpc({
  name: "tab-title.key-status",
  input: z.object({}).strict(),
  output: z.object({ configured: z.boolean(), source: z.enum(["settings", "env", "provider-file", "none"]) }).strict(),
});

/** One short title request with the saved settings. Takes no secrets and returns none. */
export const testRpc = defineRpc({
  name: "tab-title.test",
  input: z.object({}).strict(),
  output: z.discriminatedUnion("ok", [
    z.object({ ok: z.literal(true), title: z.string(), ms: z.number() }).strict(),
    z.object({ ok: z.literal(false), error: z.string() }).strict(),
  ]),
});

export const renameAllRpc = defineRpc({
  name: "tab-title.rename-all",
  input: z.object({}).strict(),
  output: z.object({ scanned: z.number(), renamed: z.number() }),
});
