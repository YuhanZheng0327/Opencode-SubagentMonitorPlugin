import { fileURLToPath } from "node:url";
import { OfficeState } from "./office-state.js";
import { createDashboardServer } from "./dashboard-server.js";
import { openFloatingWindow } from "./floating-window.js";

export const DEFAULT_PORT = 43117;

/**
 * Starts the office dashboard without OpenCode. Hook bridges from Claude Code,
 * Codex, DeepSeek Harness, Antigravity, or custom tools POST normalized events
 * to /api/ingest on the same loopback server.
 */
export async function startStandaloneOffice(options = {}) {
  const port = Number(options.port ?? process.env.OPENCODE_OFFICE_PORT ?? DEFAULT_PORT);
  const host = options.host || "127.0.0.1";
  const staticDir = fileURLToPath(new URL("../public", import.meta.url));
  const state = new OfficeState();
  let server;
  try {
    server = await createDashboardServer({
      state,
      port,
      host,
      staticDir,
      name: options.name || "opencode-office",
      onOpenFloating: () => openFloatingWindow({ baseUrl: server.url }),
    });
  } catch (error) {
    state.dispose();
    throw error;
  }
  return {
    server,
    state,
    url: server.url,
    async close() {
      await server.close();
      state.dispose();
    },
  };
}
