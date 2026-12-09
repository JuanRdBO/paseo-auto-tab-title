import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyStatusRpc, renameRpc, testRpc } from "../shared/rpc.ts";
import { autoTabTitleSettings } from "../shared/settings.ts";
import {
  DEFAULT_MAX_TITLE,
  NAMED_KEY,
  isDeepSeekHost,
  resolveApiKey,
  cleanPromptForTitling,
  deriveInitialAgentTitle,
  renameArgs,
  sanitizeGeneratedTitle,
  shouldAutoRename,
} from "./title.ts";

const LONG = "I want to make a new plugin that renames the tabs in Paseo using DeepSeek flash please";

test("deriveInitialAgentTitle matches Paseo's 60-char first-line rule", () => {
  assert.equal(deriveInitialAgentTitle(LONG), LONG.slice(0, 60).trim());
  assert.equal(deriveInitialAgentTitle(LONG)!.length, 60);
  assert.equal(deriveInitialAgentTitle("\n\n   fix   the\tbuild  \nsecond line"), "fix the build");
  assert.equal(deriveInitialAgentTitle("a".repeat(59) + " b"), "a".repeat(59));
  assert.equal(deriveInitialAgentTitle("  \n \n"), null);
});

test("cleanPromptForTitling strips transfer summaries and wrapper blocks", () => {
  const transferred = `<chat-history-summary>\nWe built the sidebar plugin.\n</chat-history-summary>\n\nNow add an archive guard`;
  assert.equal(cleanPromptForTitling(transferred), "Now add an archive guard");
  const wrapped =
    "<SYSTEM_MESSAGE>be nice</SYSTEM_MESSAGE><USER_REQUEST>Fix login redirect</USER_REQUEST><ADDITIONAL_METADATA>cwd=/x</ADDITIONAL_METADATA>";
  assert.equal(cleanPromptForTitling(wrapped), "Fix login redirect");
  assert.equal(cleanPromptForTitling("<chat-history-summary>only history</chat-history-summary>"), "only history");
  assert.equal(cleanPromptForTitling("x".repeat(5000)).length, 1200);
});

test("shouldAutoRename keeps custom names and replaces provisional ones", () => {
  assert.equal(shouldAutoRename({ title: "chat-dec10-ab" }, LONG), false);
  const custom56 = "Quarterly retention cohort deep dive for iOS app rollout";
  assert.equal(custom56.length, 56);
  assert.equal(shouldAutoRename({ title: custom56 }, LONG), false);
  // A 56-char cut of the prompt itself is still provisional.
  assert.equal(shouldAutoRename({ title: LONG.slice(0, 56) }, LONG), true);
  assert.equal(shouldAutoRename({ title: deriveInitialAgentTitle(LONG) }, LONG), true);
  assert.equal(shouldAutoRename({ title: null }, LONG), true);
  assert.equal(shouldAutoRename({ title: null, metadata: { [NAMED_KEY]: "Tab Namer" } }, LONG), false);
  const transferred = `<chat-history-summary>old</chat-history-summary>\n${LONG}`;
  assert.equal(shouldAutoRename({ title: deriveInitialAgentTitle(LONG) }, transferred), true);
  assert.equal(shouldAutoRename({ title: "<chat-history-summary>old</chat-history-summary>" }, transferred), true);
});

test("sanitizeGeneratedTitle cleans model output", () => {
  assert.equal(sanitizeGeneratedTitle('"Paseo Tab Namer"'), "Paseo Tab Namer");
  assert.equal(sanitizeGeneratedTitle("**Title:** `DeepSeek` Tab Plugin.", 40), "DeepSeek Tab Plugin");
  assert.equal(sanitizeGeneratedTitle("Title: Fix login redirect..."), "Fix login redirect");
  assert.equal(sanitizeGeneratedTitle("--rm -rf build cache:"), "rm -rf build cache");
  assert.equal(sanitizeGeneratedTitle("# Sidebar archive guard\nextra line", 40), "Sidebar archive guard");
  assert.equal(sanitizeGeneratedTitle("   \n  "), null);
  assert.equal(sanitizeGeneratedTitle('"..."'), null);
  const clamped = sanitizeGeneratedTitle("Workstream sidebar archive confirmation guard rollout");
  assert.equal(clamped, "Workstream sidebar");
  assert.ok(clamped!.length <= DEFAULT_MAX_TITLE);
  assert.ok(sanitizeGeneratedTitle("x".repeat(80))!.length <= DEFAULT_MAX_TITLE);
});

test("sanitizeGeneratedTitle clamps to a custom max length at a word boundary", () => {
  assert.equal(DEFAULT_MAX_TITLE, 18);
  const long = "Test launch message rollout plan";
  assert.equal(sanitizeGeneratedTitle(long, 16), "Test launch");
  assert.equal(sanitizeGeneratedTitle(long, 18), "Test launch");
  assert.equal(sanitizeGeneratedTitle(long, 19), "Test launch message");
  assert.equal(sanitizeGeneratedTitle(long, 40), long);
  assert.equal(sanitizeGeneratedTitle("Refusal fic check", 18), "Refusal fic check");
  assert.equal(sanitizeGeneratedTitle("x".repeat(80), 16), "x".repeat(16));
});

test("settings default maxTitleLength to 18 and keep it within 10-60", () => {
  const parse = (extra: object) => autoTabTitleSettings.schema.safeParse(extra);
  const saved = parse({ enabled: true, model: "deepseek-flash" });
  assert.equal(saved.success && saved.data.maxTitleLength, 18);
  for (const ok of [10, 60]) assert.equal(parse({ maxTitleLength: ok }).success, true, String(ok));
  for (const bad of [9, 61, 18.5]) assert.equal(parse({ maxTitleLength: bad }).success, false, String(bad));
});

test("renameArgs clamps the title to the given max length", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const name = (maxLength?: number) => renameArgs(id, "Test launch message rollout", "/h", maxLength)[2];
  assert.equal(name(), "--name=Test launch");
  assert.equal(name(19), "--name=Test launch message");
  assert.equal(name(40), "--name=Test launch message rollout");
});

test("hostile agent IDs are rejected by the RPC and the CLI wrapper", () => {
  const good = "00000000-0000-4000-8000-000000000001";
  for (const bad of ["--help", "-x", "abc def", "00000000\n--name=x", "", "00000000;rm", "../etc"]) {
    assert.equal(renameRpc.input.safeParse({ agentId: bad }).success, false, bad);
    assert.throws(() => renameArgs(bad, "Title"), bad);
  }
  assert.equal(renameRpc.input.safeParse({ agentId: good, force: true }).success, true);
  assert.deepEqual(renameArgs(good, "-Tab Namer", "/h"), [
    "agent",
    "update",
    "--name=Tab Namer",
    "--home",
    "/h",
    "--",
    good,
  ]);
});

test("the DeepSeek provider key only goes to DeepSeek hosts", async () => {
  assert.equal(isDeepSeekHost("https://api.deepseek.com"), true);
  assert.equal(isDeepSeekHost("https://eu.deepseek.com/v1"), true);
  assert.equal(isDeepSeekHost("https://api.deepseek.com.evil.io"), false);
  assert.equal(isDeepSeekHost("http://localhost:11434"), false);
});

test("resolveApiKey reports where the key comes from, and DeepSeek fallbacks stay on DeepSeek hosts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "auto-tab-title-"));
  const file = join(dir, "deepseek.env.json");
  await writeFile(file, JSON.stringify({ DEEPSEEK_API_KEY: "file-key" }));
  const missing = join(dir, "missing.json");
  const ds = "https://api.deepseek.com";
  try {
    assert.deepEqual(await resolveApiKey(" own-key ", "http://localhost:11434", {}, missing), { key: "own-key", source: "settings" });
    assert.deepEqual(await resolveApiKey("", ds, { DEEPSEEK_API_KEY: "env-key" }, file), { key: "env-key", source: "env" });
    assert.deepEqual(await resolveApiKey("", ds, {}, file), { key: "file-key", source: "provider-file" });
    assert.deepEqual(await resolveApiKey("", ds, {}, missing), { key: null, source: "none" });
    // Another host never receives the DeepSeek env or provider key.
    assert.deepEqual(await resolveApiKey("", "https://openrouter.ai/api/v1", { DEEPSEEK_API_KEY: "env-key" }, file), {
      key: null,
      source: "none",
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("key-status and test RPC contracts carry no secrets", () => {
  assert.equal(keyStatusRpc.input.safeParse({}).success, true);
  assert.equal(keyStatusRpc.input.safeParse({ apiKey: "sk-x" }).success, false);
  assert.equal(keyStatusRpc.output.safeParse({ configured: true, source: "env" }).success, true);
  assert.equal(keyStatusRpc.output.safeParse({ configured: true, source: "env", key: "sk-x" }).success, false);
  assert.equal(testRpc.input.safeParse({}).success, true);
  assert.equal(testRpc.input.safeParse({ apiKey: "sk-x" }).success, false);
  assert.equal(testRpc.output.safeParse({ ok: true, title: "Overscroll fix", ms: 520 }).success, true);
  assert.equal(testRpc.output.safeParse({ ok: false, error: "API returned HTTP 401" }).success, true);
  assert.equal(testRpc.output.safeParse({ ok: true, title: "x", ms: 1, apiKey: "sk-x" }).success, false);
});

test("settings accept only https or local http base URLs", () => {
  const parse = (baseUrl: string) => autoTabTitleSettings.schema.safeParse({ baseUrl }).success;
  assert.equal(parse("https://api.deepseek.com"), true);
  assert.equal(parse("http://localhost:11434"), true);
  assert.equal(parse("http://127.0.0.1:8080/v1"), true);
  assert.equal(parse("http://api.deepseek.com"), false);
  assert.equal(parse("file:///etc/passwd"), false);
});
