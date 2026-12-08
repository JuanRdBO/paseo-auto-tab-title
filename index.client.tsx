import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AutoTabTitleSettings } from "./client/settings.tsx";
import { renameAllRpc, renameRpc } from "./shared/rpc.ts";

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addSettingsScreen({ id: "auto-tab-title", title: "Auto Tab Title", icon: "Tag", Component: AutoTabTitleSettings }),
    client.addAction({
      id: "rename-current",
      title: "Auto-name current tab",
      icon: "Tag",
      context: "agent",
      async run({ agent, rpc }) {
        await rpc(renameRpc, { agentId: agent.id, force: true });
      },
    }),
    client.addAction({
      id: "rename-untitled",
      title: "Auto-name truncated tabs",
      icon: "Tags",
      context: "global",
      async run({ rpc }) {
        await rpc(renameAllRpc, {});
      },
    }),
    client.addCommandCenterItem({ id: "rename-current", action: "rename-current", keywords: ["rename", "title", "tab"] }),
    client.addCommandCenterItem({ id: "rename-untitled", action: "rename-untitled", keywords: ["rename", "title", "tabs"] }),
  ];
  return () => removers.forEach((remove) => remove());
}
