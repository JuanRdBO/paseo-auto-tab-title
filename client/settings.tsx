import { useCallback, useEffect, useState } from "react";
import { Text } from "react-native";
import { type PluginSurfaceProps, type SettingsState, useRpc, useSettings } from "@getpaseo/plugin/client";
import {
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsSection,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { keyStatusRpc, renameAllRpc, testRpc } from "../shared/rpc.ts";
import { autoTabTitleSettings } from "../shared/settings.ts";

type ReadySettings = Extract<SettingsState<typeof autoTabTitleSettings.schema>, { status: "ready" }>;
type Values = ReadySettings["values"];
type Result = { text: string; failed?: boolean };

const KEY_STATUS = {
  settings: "API key saved on this host.",
  env: "Using DEEPSEEK_API_KEY from host environment.",
  "provider-file": "Using DeepSeek key from Paseo provider config.",
  none: "No API key configured. Paste a DeepSeek key below (or set DEEPSEEK_API_KEY on the host).",
} as const;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Keyed by revision: a save remounts it with the saved values, and unsaved edits survive re-renders. */
function Editor({ settings }: { settings: ReadySettings }) {
  const [draft, setDraft] = useState(settings.values);
  const [maxLength, setMaxLength] = useState(String(settings.values.maxTitleLength));
  const [maxLengthError, setMaxLengthError] = useState<string | null>(null);
  const set = <Key extends keyof Values>(key: Key) => (value: Values[Key]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const save = useCallback(() => {
    const parsed = Number(maxLength.trim());
    if (!/^\d+$/.test(maxLength.trim()) || parsed < 10 || parsed > 60) {
      setMaxLengthError("Enter a whole number from 10 to 60.");
      return;
    }
    setMaxLengthError(null);
    void settings.save({ ...draft, maxTitleLength: parsed }, settings.revision);
  }, [draft, maxLength, settings]);
  const disabled = settings.saving;

  return (
    <SettingsCard>
      <SettingsSwitch label="Auto-rename new tabs" value={draft.enabled} onValueChange={set("enabled")} disabled={disabled} />
      <SettingsSwitch
        label="Also rename truncated workspaces"
        hint="Only updates workspaces still showing the first-prompt prefix."
        value={draft.renameWorkspace}
        onValueChange={set("renameWorkspace")}
        disabled={disabled}
      />
      <SettingsInput
        label="DeepSeek API key"
        hint="Stored on this host only. Leave blank to use DEEPSEEK_API_KEY on the host."
        placeholder="sk-..."
        initialValue={draft.apiKey}
        onChangeText={set("apiKey")}
        secureTextEntry
        disabled={disabled}
      />
      <SettingsInput
        label="Model"
        hint="Default: deepseek-flash (DeepSeek). Works with any chat-completions model."
        placeholder="deepseek-flash"
        initialValue={draft.model}
        onChangeText={set("model")}
        disabled={disabled}
      />
      <SettingsInput
        label="API base URL"
        hint="HTTPS URL or localhost for OpenAI-compatible endpoints."
        placeholder="https://api.deepseek.com"
        initialValue={draft.baseUrl}
        onChangeText={set("baseUrl")}
        disabled={disabled}
      />
      <SettingsInput
        label="Max title length"
        hint="Characters (10–60). Default 18 fits narrow Paseo tabs without clipping."
        placeholder="18"
        initialValue={maxLength}
        onChangeText={setMaxLength}
        error={maxLengthError}
        disabled={disabled}
      />
      <SettingsAction
        label="Save settings"
        actionLabel={settings.saving ? "Saving" : "Save"}
        onPress={save}
        disabled={disabled}
        error={settings.saveError}
      />
    </SettingsCard>
  );
}

/** Key status, Test connection and Rename existing tabs. Lives outside the keyed editor so results survive a save. */
function useTools(revision: string) {
  const keyStatus = useRpc(keyStatusRpc);
  const test = useRpc(testRpc);
  const renameAll = useRpc(renameAllRpc);
  const [status, setStatus] = useState("Checking API key...");
  const [testResult, setTestResult] = useState<Result | null>(null);
  const [renameResult, setRenameResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<"test" | "rename" | null>(null);

  // Re-check after every save.
  useEffect(() => {
    let live = true;
    keyStatus({})
      .then(({ source }) => live && setStatus(KEY_STATUS[source]))
      .catch((error) => live && setStatus(`Could not check the API key: ${message(error)}`));
    return () => {
      live = false;
    };
  }, [keyStatus, revision]);

  const runTest = async () => {
    setBusy("test");
    try {
      const result = await test({});
      setTestResult(result.ok ? { text: `OK: ${result.title} (${result.ms}ms)` } : { text: `Error: ${result.error}`, failed: true });
    } catch (error) {
      setTestResult({ text: `Error: ${message(error)}`, failed: true });
    } finally {
      setBusy(null);
    }
  };

  const runRenameAll = async () => {
    setBusy("rename");
    try {
      const { scanned, renamed } = await renameAll({});
      setRenameResult({ text: `Renamed ${renamed} ${renamed === 1 ? "tab" : "tabs"} (${scanned - renamed} skipped)` });
    } catch (error) {
      setRenameResult({ text: `Error: ${message(error)}`, failed: true });
    } finally {
      setBusy(null);
    }
  };

  return {
    status,
    card: (
      <SettingsCard>
        <SettingsAction
          label="Test connection"
          hint={testResult && !testResult.failed ? testResult.text : "Sends one sample prompt with the saved settings."}
          error={testResult?.failed ? testResult.text : null}
          actionLabel={busy === "test" ? "Testing" : "Test"}
          onPress={() => void runTest()}
          disabled={busy !== null}
        />
        <SettingsAction
          label="Rename existing truncated tabs"
          hint={renameResult && !renameResult.failed ? renameResult.text : "Renames open tabs that still show the first-prompt prefix. Custom names are kept."}
          error={renameResult?.failed ? renameResult.text : null}
          actionLabel={busy === "rename" ? "Renaming" : "Rename"}
          onPress={() => void runRenameAll()}
          disabled={busy !== null}
        />
      </SettingsCard>
    ),
  };
}

function Ready({ settings, theme }: { settings: ReadySettings; theme: PluginSurfaceProps["theme"] }) {
  const tools = useTools(settings.revision);
  return (
    <SettingsSection title="Auto Tab Title">
      <Text style={{ color: theme.colors.foregroundMuted }}>{tools.status}</Text>
      <Editor key={settings.revision} settings={settings} />
      {tools.card}
    </SettingsSection>
  );
}

export function AutoTabTitleSettings({ theme }: PluginSurfaceProps) {
  const settings = useSettings(autoTabTitleSettings);
  const text = { color: theme.colors.foreground };
  if (settings.status === "loading") return <Text style={text}>Loading settings</Text>;
  if (settings.status !== "ready") {
    return (
      <SettingsSection title="Auto Tab Title">
        <Text style={text}>{settings.error}</Text>
        <SettingsAction label="Try again" actionLabel="Reload" onPress={() => void settings.reload()} />
        {settings.status === "invalid" ? (
          <SettingsAction label="Restore default settings" actionLabel="Reset" onPress={() => void settings.reset()} />
        ) : null}
      </SettingsSection>
    );
  }
  return <Ready settings={settings} theme={theme} />;
}
