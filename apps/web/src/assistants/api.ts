/** AI assistants (Claude and others) that may look things up in BookBandit. Server: apps/server/src/assistants. */
import { isDemo, request } from "../api/client";

export interface Assistant {
  id: string;
  name: string;
  /** Where its sign-in came from, e.g. "claude.ai". The name is its own claim; this isn't. */
  host: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface MyAssistants {
  enabled: boolean;
  /** The address to give an assistant. */
  url: string;
  items: Assistant[];
}

export interface AssistantAdminSettings {
  enabled: boolean;
  publicUrl: string;
  url: string;
}

export interface ConnectRequest {
  client: { name: string; host: string; onThisComputer: boolean };
  person: { displayName: string };
}

const DAY = 86_400_000;
const demo = {
  settings: { enabled: true, publicUrl: "https://books.example.com", url: "https://books.example.com/mcp" } as AssistantAdminSettings,
  items: [
    { id: "a1", name: "Claude", host: "claude.ai", createdAt: Date.now() - 12 * DAY, lastUsedAt: Date.now() - 2 * 3_600_000 },
    { id: "a2", name: "Claude Code", host: "localhost", createdAt: Date.now() - 3 * DAY, lastUsedAt: null },
  ] as Assistant[],
};

export const assistantsApi = {
  async mine(): Promise<MyAssistants> {
    if (isDemo) return { enabled: demo.settings.enabled, url: demo.settings.url, items: demo.items };
    return request("/api/assistants");
  },
  async disconnect(id: string): Promise<void> {
    if (isDemo) {
      demo.items = demo.items.filter((a) => a.id !== id);
      return;
    }
    await request(`/api/assistants/${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  async settings(): Promise<AssistantAdminSettings> {
    return isDemo ? demo.settings : request("/api/admin/assistants");
  },
  async saveSettings(body: { enabled: boolean; publicUrl: string }): Promise<AssistantAdminSettings> {
    if (isDemo) return (demo.settings = { ...body, url: `${body.publicUrl || window.location.origin}/mcp` });
    return request("/api/admin/assistants", { method: "PUT", body: JSON.stringify(body) });
  },
  /** Who is asking, for the /connect page. `search` is the query the assistant sent the person here with. */
  async readRequest(search: string): Promise<ConnectRequest> {
    if (isDemo) return { client: { name: "Claude", host: "claude.ai", onThisComputer: false }, person: { displayName: "Sam" } };
    return request(`/api/assistants/authorize${search}`);
  },
  /** Answers it; the person then goes to `redirect`, back to the assistant. */
  async answer(search: string, approve: boolean): Promise<{ redirect: string }> {
    if (isDemo) return { redirect: "/" };
    return request("/api/assistants/authorize", {
      method: "POST",
      body: JSON.stringify({ approve, request: Object.fromEntries(new URLSearchParams(search)) }),
    });
  },
};
