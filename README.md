# Auto Tab Title

A [Paseo](https://paseo.sh) plugin that gives agent tabs short, meaningful names, like `Login redirect fix`, in place of the first 60 characters of the prompt.

https://raw.githubusercontent.com/JuanRdBO/paseo-auto-tab-title/main/media/demo.mp4

[![Before and after: truncated tabs become short names, plus the Settings screen](media/preview.png)](media/demo.mp4)

[Watch the demo video](media/demo.mp4)

## Features

- Names each new top-level agent tab from its first prompt, with DeepSeek `deepseek-flash` or any OpenAI-compatible chat-completions model.
- Keeps custom names. A tab is renamed only while it has no title or still shows Paseo's first-prompt prefix.
- Skips subagents and background agents. Names each tab once.
- Waits for the first reply when the prompt is too short to name ("hey").
- Ignores the history summary in tabs moved with "Continue in new tab".
- Optionally renames workspaces that still show the first-prompt prefix.
- Settings screen with key status, Test connection, and Rename existing truncated tabs.
- **Max title length** in Settings (10–60 characters, default 18) keeps names inside narrow tabs.

## Install

```sh
paseo plugin add git:JuanRdBO/paseo-auto-tab-title
```

Requires Paseo 0.20.0 or later. Plugins must be enabled on the daemon (Settings > Plugins).

## Add an API key

1. Open **Settings > Auto Tab Title**.
2. Paste a [DeepSeek API key](https://platform.deepseek.com/api_keys) and press **Save**.
3. Press **Test**. You should see something like `OK: Overscroll bounce fix (520ms)`.

For another OpenAI-compatible provider, also set **Model** and **API base URL** (for example `https://api.openai.com/v1`, or `http://localhost:11434/v1` for a local model). Plain HTTP is accepted only for `localhost` and `127.0.0.1`.

With the DeepSeek base URL and no key in settings, the plugin falls back to `DEEPSEEK_API_KEY` in the daemon's environment, then to `~/.paseo/providers/deepseek.env.json`.

## Command Center

| Command | What it does |
| --- | --- |
| Auto-name current tab | Names the open tab now, even if it already has a name. |
| Auto-name truncated tabs | Names every open top-level tab that still shows its first-prompt prefix, three at a time. |

## Privacy and security

- For each tab it names, the daemon sends up to 1,200 characters of the first prompt (plus up to 400 characters of the first reply, for very short prompts) to the configured endpoint over HTTPS.
- Tabs are renamed with the local `paseo agent update` CLI, run without a shell and with an 8-second timeout. Agent IDs are validated first.
- Any API key entered in Settings is stored in host-scoped plugin settings on the Paseo daemon (masked in the Settings form) and is never logged or stored on agents. Host environment and provider-file keys (`DEEPSEEK_API_KEY`, `~/.paseo/providers/deepseek.env.json`) stay server-side and are never returned to clients.
- DeepSeek key fallbacks (`DEEPSEEK_API_KEY`, the Paseo provider file) are used only for DeepSeek hosts.
- The chosen name is stored in agent metadata (`auto-tab-title.named`) so a tab is not renamed twice.

## Development

```sh
npm install
npm run typecheck
npm test
paseo plugin add "$(pwd)"
paseo plugin reload auto-tab-title
paseo plugin logs auto-tab-title
```

## License

MIT
