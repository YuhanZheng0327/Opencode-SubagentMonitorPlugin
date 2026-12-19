/**
 * Local preview server: `npm run dev`
 * Starts the dashboard with a scripted multi-agent office scene; no OpenCode needed.
 */
import { fileURLToPath } from "node:url";
import { OfficeState } from "./office-state.js";
import { createDashboardServer } from "./dashboard-server.js";
import { openFloatingWindow } from "./floating-window.js";
import { runDemo } from "./demo-script.js";

const port = Number(process.env.PORT || process.env.OPENCODE_OFFICE_PORT || 43118);
const speed = Number(process.env.DEMO_SPEED || 1);
const staticDir = fileURLToPath(new URL("../public", import.meta.url));

const state = new OfficeState();
const server = await createDashboardServer({
  state,
  port,
  staticDir,
  name: "opencode-office-dev",
  onOpenFloating: () => openFloatingWindow({ baseUrl: server.url }),
});
const stopDemo = runDemo(state, { speed, loop: true });

console.log(`[opencode-office] demo dashboard: ${server.url}`);
console.log("[opencode-office] press Ctrl+C to stop");

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  stopDemo();
  await server.close();
  state.dispose();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
