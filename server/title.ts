import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { AGENT_ID } from "../shared/rpc.ts";

export const NAMED_KEY = "auto-tab-title.named";
export const DEFAULT_MAX_TITLE = 18;
const MAX_PROMPT = 1200;

/** Paseo's provisional title: first non-empty line, whitespace collapsed, first 60 chars. */
export function deriveInitialAgentTitle(prompt: string): string | null {
  const line = prompt
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const title = line?.replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return title ? title : null;
}

/** Drops transfer summaries and wrapper blocks so only the user's own request remains. */
export function cleanPromptForTitling(prompt: string): string {
  const summary = prompt.match(/<chat-history-summary>([\s\S]*?)<\/chat-history-summary>/i)?.[1] ?? "";
  let text = prompt
    .replace(/<chat-history-summary>[\s\S]*?(<\/chat-history-summary>|$)/gi, "")
    .replace(/<(ADDITIONAL_METADATA|SYSTEM_MESSAGE)>[\s\S]*?(<\/\1>|$)/gi, "")
    .replace(/<\/?USER_REQUEST>/gi, "")
    .replace(/<[a-z][\w-]*\b[^>]*\/>/gi, "")
    .trim();
  // A transfer with no new prompt: the summary is all there is.
  if (!text) text = summary.trim();
  return text.slice(0, MAX_PROMPT).trim();
}

/** True when the agent still has no title or only Paseo's provisional prompt prefix. */
export function shouldAutoRename(
  agent: { title: string | null; metadata?: Record<string, unknown> | null },
  rawPrompt: string,
): boolean {
  if (agent.metadata?.[NAMED_KEY]) return false;
  if (!agent.title) return true;
  return [rawPrompt, cleanPromptForTitling(rawPrompt)].some((prompt) => {
    if (agent.title === deriveInitialAgentTitle(prompt)) return true;
    // A cut-off provisional title from a slightly different prompt text: long, and a prefix of the prompt.
    const flat = prompt.replace(/\s+/g, " ").trim();
    return agent.title!.length >= 55 && agent.title!.length <= 60 && flat.startsWith(agent.title!);
  });
}

export function sanitizeGeneratedTitle(raw: string, maxLength = DEFAULT_MAX_TITLE): string | null {
  const line = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  const strip = (s: string) =>
    s
      .replace(/^[\s#>*_`"'“”‘’\-–—]+/, "")
      .replace(/(\.{3}|…|[\s.:;,!?`"'“”‘’*_\-–—])+$/, "");
  let title = strip(line)
    .replace(/^title\s*:\s*/i, "")
    .replace(/[`"“”*]/g, "")
    .replace(/\s+/g, " ");
  title = strip(title);
  if (title.length > maxLength) {
    const cut = title.slice(0, maxLength + 1);
    const space = cut.lastIndexOf(" ");
    title = strip(space > 0 ? cut.slice(0, space) : cut.slice(0, maxLength));
  }
  return title || null;
}

export function systemPrompt(maxLength: number): string {
  const label =
    maxLength <= 20
      ? `a 1-3 word ultra-short label (at most ${maxLength} characters)`
      : `a 2-4 short word label (at most ${maxLength} characters)`;
  return [
    `You name very narrow chat tabs. Reply with ${label}`,
    "that captures the core topic so the user recognizes it at a glance without truncation.",
    "Examples: Sidebar plugin, DeepInfra outage, 5-armed flag, Login redirect fix, Disk at 93%.",
    "Rules: no quotes, no markdown, no trailing punctuation, no filler words",
    '(never use "question", "help", "task", "request", "chat", "discussion", "general").',
    "Reply with the label only.",
  ].join(" ");
}

export interface DeepSeekConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  maxTitleLength?: number;
}

export async function generateTitleWithDeepSeek(text: string, config: DeepSeekConfig): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await requestTitle(text, config, controller.signal);
  } catch (error) {
    throw controller.signal.aborted ? new Error("Request timed out after 8s") : error;
  } finally {
    clearTimeout(timer);
  }
}

async function requestTitle(text: string, config: DeepSeekConfig, signal: AbortSignal): Promise<string | null> {
  const maxLength = config.maxTitleLength ?? DEFAULT_MAX_TITLE;
  const response = await fetch(`${config.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.model,
      temperature: 0.2,
      max_tokens: Math.min(32, Math.max(12, Math.ceil(maxLength * 0.8))),
      // deepseek-flash reasons by default and would spend every token thinking. Other endpoints may reject the field.
      ...(isDeepSeekHost(config.baseUrl) ? { thinking: { type: "disabled" } } : {}),
      messages: [
        { role: "system", content: systemPrompt(maxLength) },
        { role: "user", content: text },
      ],
    }),
    signal,
  });
  if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return sanitizeGeneratedTitle(body.choices?.[0]?.message?.content ?? "", maxLength);
}

export function isDeepSeekHost(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname;
    return host === "api.deepseek.com" || host.endsWith(".deepseek.com");
  } catch {
    return false;
  }
}

export type KeySource = "settings" | "env" | "provider-file" | "none";

/**
 * Settings override, then $DEEPSEEK_API_KEY, then the Paseo DeepSeek provider file. The DeepSeek
 * fallbacks apply only when `baseUrl` is a DeepSeek host, so that key never goes elsewhere.
 * The key stays in server memory: never logged, returned by an RPC, or written anywhere.
 */
export async function resolveApiKey(
  override: string,
  baseUrl: string,
  env: NodeJS.ProcessEnv = process.env,
  providerFile = join(homedir(), ".paseo", "providers", "deepseek.env.json"),
): Promise<{ key: string | null; source: KeySource }> {
  if (override.trim()) return { key: override.trim(), source: "settings" };
  if (!isDeepSeekHost(baseUrl)) return { key: null, source: "none" };
  if (env.DEEPSEEK_API_KEY?.trim()) return { key: env.DEEPSEEK_API_KEY.trim(), source: "env" };
  try {
    const key = JSON.parse(await readFile(providerFile, "utf8"))?.DEEPSEEK_API_KEY;
    if (typeof key === "string" && key.trim()) return { key: key.trim(), source: "provider-file" };
  } catch {}
  return { key: null, source: "none" };
}

/** $PASEO_BIN, the macOS app bundle, ~/.local/bin, then `paseo` on PATH. */
function paseoBin(): string {
  if (process.env.PASEO_BIN) return process.env.PASEO_BIN;
  const candidates = ["/Applications/Paseo.app/Contents/Resources/bin/paseo", join(homedir(), ".local/bin/paseo")];
  return candidates.find((path) => existsSync(path)) ?? "paseo";
}

/** Argv for `paseo agent update`. Throws on an ID or title that could be read as anything else. */
export function renameArgs(
  agentId: string,
  title: string,
  home = process.env.PASEO_HOME,
  maxLength = DEFAULT_MAX_TITLE,
): string[] {
  if (!AGENT_ID.test(agentId)) throw new Error("Invalid agent ID");
  const safe = sanitizeGeneratedTitle(title, maxLength);
  if (!safe) throw new Error("Empty title");
  return ["agent", "update", `--name=${safe}`, ...(home ? ["--home", home] : []), "--", agentId];
}

export async function renameAgentViaCli(agentId: string, title: string, maxLength = DEFAULT_MAX_TITLE): Promise<void> {
  await promisify(execFile)(paseoBin(), renameArgs(agentId, title, undefined, maxLength), { timeout: 8000 });
}
