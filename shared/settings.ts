import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const autoTabTitleSettings = defineSettings({
  id: "auto-tab-title",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    /** Optional override. Empty falls back to $DEEPSEEK_API_KEY, then ~/.paseo/providers/deepseek.env.json. */
    apiKey: z.string().default(""),
    /** https only, or plain http to a model on this machine. */
    baseUrl: z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value);
        return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
      }, "Use an https URL, or http://localhost / http://127.0.0.1")
      .default("https://api.deepseek.com"),
    model: z.string().min(1).default("deepseek-flash"),
    renameWorkspace: z.boolean().default(true),
  }),
});

export type AutoTabTitleSettings = z.output<typeof autoTabTitleSettings.schema>;
