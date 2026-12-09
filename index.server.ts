import type { PluginHookContext, PluginServerContext } from "@getpaseo/plugin/server";
import { keyStatusRpc, renameAllRpc, renameRpc, testRpc } from "./shared/rpc.ts";
import { autoTabTitleSettings } from "./shared/settings.ts";
import {
  NAMED_KEY,
  cleanPromptForTitling,
  deriveInitialAgentTitle,
  generateTitleWithDeepSeek,
  renameAgentViaCli,
  resolveApiKey,
  shouldAutoRename,
} from "./server/title.ts";

type PaseoApi = PluginHookContext["paseo"];
type Phase = "before" | "after" | "manual" | "scan";
interface AgentInfo {
  id: string;
  title: string | null;
  workspaceId: string | null;
  metadata?: Record<string, unknown> | null;
}

const SHORT_PROMPT = 12;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** First user message, plus the next user or assistant text for context, from the start of the timeline. */
async function readOpening(paseo: PaseoApi, agentId: string) {
  const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "after", limit: 12 });
  const items = page.entries
    .map(({ item }) => ({ type: item.type, text: "text" in item && typeof item.text === "string" ? item.text.trim() : "" }))
    .filter((item) => item.text && (item.type === "user_message" || item.type === "assistant_message"));
  const first = items.findIndex((item) => item.type === "user_message");
  if (first < 0) return null;
  return { first: items[first].text, next: items[first + 1]?.text ?? "" };
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(autoTabTitleSettings);
  const inFlight = new Set<string>();
  const skipped = new Set<string>(); // agents with a custom title; checked once per daemon run

  async function nameAgent(paseo: PaseoApi, agent: AgentInfo, phase: Phase): Promise<string | null> {
    const force = phase === "manual";
    if (inFlight.has(agent.id) || (!force && skipped.has(agent.id))) return null;
    if (!force && agent.metadata?.[NAMED_KEY]) return null;
    inFlight.add(agent.id);
    try {
      const config = await readConfig();
      if (!config.enabled && (phase === "before" || phase === "after")) return null;

      let opening = await readOpening(paseo, agent.id);
      if (!opening && phase === "before") {
        await sleep(500);
        opening = await readOpening(paseo, agent.id);
      }
      if (!opening) return null; // turn.after picks it up

      const raw = opening.first;
      const cleaned = cleanPromptForTitling(raw);
      if (!force && !shouldAutoRename(agent, raw)) {
        skipped.add(agent.id);
        return null;
      }
      // "hey" alone names nothing; wait for the reply when it is still coming.
      let input = cleaned;
      if (cleaned.length < SHORT_PROMPT) {
        if (phase === "before") return null;
        if (opening.next) input = `${cleaned}\n\nContext: ${opening.next.slice(0, 400)}`;
      }
      if (!input) return null;

      const { key: apiKey } = await resolveApiKey(config.apiKey, config.baseUrl);
      if (!apiKey) {
        // Quiet on every turn until a key is set; the settings screen shows the status.
        if (force) throw new Error("No API key configured (Settings > Auto Tab Title)");
        return null;
      }
      const started = Date.now();
      const title = await generateTitleWithDeepSeek(input, {
        apiKey,
        baseUrl: config.baseUrl,
        model: config.model,
        maxTitleLength: config.maxTitleLength,
      });
      if (!title) return null;
      await renameAgentViaCli(agent.id, title, config.maxTitleLength);
      await paseo.agents.ref(agent.id).setMetadata({ [NAMED_KEY]: title });
      console.log(`auto-tab-title: ${agent.id} -> "${title}" (${phase}, ${Date.now() - started}ms)`);

      if (config.renameWorkspace && agent.workspaceId) {
        const workspace = paseo.workspaces.ref(agent.workspaceId);
        const current = await workspace.refresh();
        const name = current?.name ?? null;
        if (current && (!name || name === deriveInitialAgentTitle(raw) || name === deriveInitialAgentTitle(cleaned))) {
          await workspace.setTitle(title);
        }
      }
      return title;
    } catch (error) {
      console.error(`auto-tab-title: ${agent.id} failed (${phase}): ${error instanceof Error ? error.message : error}`);
      if (force) throw error;
      return null;
    } finally {
      inFlight.delete(agent.id);
    }
  }

  const onTurn = (phase: "before" | "after") =>
    async ({ agent }: { agent: AgentInfo & { background: boolean; parentAgentId: string | null } }, { paseo }: { paseo: PaseoApi }) => {
      if (agent.background || agent.parentAgentId !== null) return;
      // Do not hold the turn hook open on a network call.
      void nameAgent(paseo, agent, phase);
    };
  server.addHook("agent.turn.before", onTurn("before"));
  server.addHook("agent.turn.after", onTurn("after"));

  async function readConfig() {
    const state = await settings.read();
    if (state.status !== "ready") throw new Error("Settings are invalid. Reset them in Settings.");
    return state.values;
  }

  server.handle(keyStatusRpc, async () => {
    const config = await readConfig();
    const { key, source } = await resolveApiKey(config.apiKey, config.baseUrl);
    return { configured: key !== null, source };
  });

  server.handle(testRpc, async () => {
    try {
      const config = await readConfig();
      const { key } = await resolveApiKey(config.apiKey, config.baseUrl);
      if (!key) return { ok: false as const, error: "No API key configured" };
      const started = Date.now();
      const title = await generateTitleWithDeepSeek("Fix mobile overscroll bounce in sidebar list", {
        apiKey: key,
        baseUrl: config.baseUrl,
        model: config.model,
        maxTitleLength: config.maxTitleLength,
      });
      if (!title) return { ok: false as const, error: "The model returned an empty title" };
      return { ok: true as const, title, ms: Date.now() - started };
    } catch (error) {
      // Error text comes from fetch or the HTTP status, never from request headers.
      return { ok: false as const, error: error instanceof Error ? error.message : "Request failed" };
    }
  });

  server.handle(renameRpc, async ({ agentId, force }, { paseo }) => {
    const snapshot = await paseo.agents.ref(agentId).refresh();
    if (!snapshot) throw new Error("Agent not found");
    const { agent } = snapshot;
    const info = { id: agent.id, title: agent.title, workspaceId: agent.workspaceId ?? null, metadata: agent.metadata };
    return { title: await nameAgent(paseo, info, force ? "manual" : "scan") };
  });

  server.handle(renameAllRpc, async (_input, { paseo }) => {
    const agents: AgentInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await paseo.agents.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } });
      for (const { agent } of page.entries) {
        if (agent.archivedAt || agent.background || agent.internal || agent.labels["paseo.parent-agent-id"]) continue;
        agents.push({ id: agent.id, title: agent.title, workspaceId: agent.workspaceId ?? null, metadata: agent.metadata });
      }
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);

    let renamed = 0;
    const queue = [...agents];
    const worker = async () => {
      for (let agent = queue.shift(); agent; agent = queue.shift()) {
        if (await nameAgent(paseo, agent, "scan")) renamed++;
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { scanned: agents.length, renamed };
  });

  return () => {
    inFlight.clear();
    skipped.clear();
  };
}
