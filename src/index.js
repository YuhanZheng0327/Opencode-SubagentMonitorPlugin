import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import { OfficeState } from "./office-state.js";
import { createDashboardServer } from "./dashboard-server.js";
import { openFloatingWindow } from "./floating-window.js";

const DEFAULT_PORT = 43117;

function resolvePort(options) {
  const candidates = [options?.port, process.env.OPENCODE_OFFICE_PORT, DEFAULT_PORT];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === "") continue;
    const port = Number(candidate);
    if (Number.isInteger(port) && port > 0 && port < 65536) return port;
  }
  return DEFAULT_PORT;
}

function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    const onAbort = () => done();
    const timer = setTimeout(done, ms);
    if (typeof timer.unref === "function") timer.unref();
    if (signal.aborted) done();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * OpenCode server plugin entry.
 * Subscribes to the server event stream and serves a loopback-only office dashboard.
 */
export default Plugin.define({
  id: "opencode-office",
  async setup(ctx) {
    const port = resolvePort(ctx.options);
    const staticDir = fileURLToPath(new URL("../public", import.meta.url));
    const state = new OfficeState();
    let server;
    try {
      server = await createDashboardServer({
        state,
        port,
        staticDir,
        name: "opencode-office",
        onOpenFloating: () => openFloatingWindow({ baseUrl: server.url }),
      });
    } catch (error) {
      console.error(`[opencode-office] dashboard could not start: ${error.message}`);
      state.dispose();
      return;
    }

    console.log(`[opencode-office] dashboard ready at ${server.url}`);
    console.log(
      `[opencode-office] set OPENCODE_OFFICE_PORT or plugin option "port" to change it; events are read-only and stay on loopback.`,
    );

    const controller = new AbortController();
    const hydrating = new Set();

    // If an event arrives for a session first seen mid-run (for example after a
    // plugin reload), fetch its metadata once so the card shows title/model/agent.
    const hydrate = async (sessionID) => {
      if (!sessionID || hydrating.has(sessionID) || state.hasMetadata(sessionID)) return;
      hydrating.add(sessionID);
      try {
        const info = await ctx.session.get({ sessionID });
        if (!info || controller.signal.aborted) return;
        if (info.parentID && info.parentID !== sessionID && !state.hasMetadata(info.parentID) && !hydrating.has(info.parentID)) {
          await hydrate(info.parentID);
        }
        if (controller.signal.aborted) return;
        state.applyEvent({
          type: "session.hydrate",
          data: {
            sessionID,
            parentID: info.parentID,
            title: info.title,
            agent: info.agent,
            model: info.model,
            location: info.location,
          },
        });
      } catch {
        // Session may already be gone; the next real event will recreate a stub.
      } finally {
        hydrating.delete(sessionID);
      }
    };

    // Subscription streams are volatile: if iteration ends or throws, reconnect with backoff.
    void (async () => {
      let failures = 0;
      while (!controller.signal.aborted) {
        try {
          for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
            if (controller.signal.aborted) break;
            failures = 0;
            const type = event?.type;
            const data = event?.data || {};
            const sessionID = data.sessionID || data.sessionId || (typeof type === "string" && type.startsWith("session.") ? data.id : undefined);
            const hadMetadata = sessionID ? state.hasMetadata(sessionID) : false;
            state.applyEvent(event);
            if (sessionID && type !== "session.created" && !hadMetadata && !state.hasMetadata(sessionID)) {
              void hydrate(sessionID);
            }
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          console.error(`[opencode-office] event stream interrupted: ${error?.message || error}; reconnecting`);
        }
        if (controller.signal.aborted) break;
        failures = Math.min(failures + 1, 5);
        await abortableSleep(Math.min(15000, 500 * 2 ** (failures - 1)), controller.signal);
      }
    })();

    return async () => {
      controller.abort();
      await server.close();
      state.dispose();
      console.log("[opencode-office] dashboard stopped");
    };
  },
});
