Auto Tab Title gives each new agent tab a short, meaningful name, like `Login redirect fix` or `DeepInfra outage`, in place of the first 60 characters of your prompt.

## How it works

When a new top-level agent starts its first turn, the plugin reads the first prompt and asks a language model for a 1–3 word label. It then renames the tab. By default it uses DeepSeek's `deepseek-flash` model. Any OpenAI-compatible chat-completions endpoint also works.

- A tab is renamed only while it has no title or still shows Paseo's first-prompt prefix. Names you or a parent agent set are never replaced.
- Each tab is named once. Subagents and background agents are skipped.
- A very short first prompt, such as "hey", waits for the first reply so the name has context.
- For a tab moved with "Continue in new tab", the carried-over history summary is ignored, and the new request names the tab.
- Optionally, a workspace that still shows the first-prompt prefix gets the same name.

## Setup

Requires Paseo 0.20.0 or later. Developed and tested on macOS.

Open Settings, then Auto Tab Title, and paste a DeepSeek API key. To use another provider, also set the model and the API base URL. Test connection sends one sample prompt and shows the result.

**Max title length** (10–60 characters, default 18) sets the longest name the plugin will give a tab.

Without a key in settings, and only when the base URL is a DeepSeek host, the plugin uses `DEEPSEEK_API_KEY` from the daemon's environment, then `~/.paseo/providers/deepseek.env.json`. The settings screen shows which source is in use.

## Commands

- **Auto-name current tab** (Command Center, agent): names the open tab now, even if it already has a name.
- **Auto-name truncated tabs** (Command Center): names every open top-level tab that still shows its first-prompt prefix, three at a time. The settings screen has the same action.

## Data and permissions

- **Network:** the daemon sends an HTTPS request to the configured endpoint, `https://api.deepseek.com` by default, for each tab it names. The request holds up to 1,200 characters of the tab's first prompt. For a very short prompt it also holds up to 400 characters of the first reply. Plain HTTP is allowed only for `localhost` and `127.0.0.1`.
- **Local command:** to rename a tab, the daemon runs the local `paseo` CLI (`paseo agent update`) without a shell, with an 8-second timeout. The agent ID is checked before the call.
- **Storage:** settings, including any API key entered in Settings, are stored in host-scoped plugin settings on the Paseo daemon (masked in the Settings screen) and are never logged or stored on agents. Environment and provider-file keys (`DEEPSEEK_API_KEY`, `~/.paseo/providers/deepseek.env.json`) stay server-side and are never returned to clients. The plugin stores the chosen name in each agent's `auto-tab-title.named` metadata so it does not name a tab twice.
- **Key fallbacks:** `DEEPSEEK_API_KEY` and `~/.paseo/providers/deepseek.env.json` are read only when the base URL is a DeepSeek host, so a DeepSeek key is never sent to another provider.
