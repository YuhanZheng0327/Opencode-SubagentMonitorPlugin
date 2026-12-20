import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { OfficeState } from "../src/office-state.js";
import { createDashboardServer } from "../src/dashboard-server.js";

const staticDir = fileURLToPath(new URL("../public", import.meta.url));
const MODEL = { providerID: "deepseek", id: "deepseek-v4.1-flash" };

function request(server, path, options = {}) {
  const { method = "GET", headers = {}, body } = options;
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: server.port, path, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    req.setTimeout(4000, () => req.destroy(new Error("request timeout")));
    if (body) req.write(body);
    req.end();
  });
}

async function withServer(options, fn) {
  const state = new OfficeState();
  const server = await createDashboardServer({
    state,
    port: 0,
    staticDir,
    name: "office-test",
    floatingAvailable: false,
    ...options,
  });
  try {
    await fn({ state, server });
  } finally {
    await server.close();
    state.dispose();
  }
}

test("serves static pages, state, health and security headers", async () => {
  await withServer({}, async ({ server }) => {
    const health = await request(server, "/api/health");
    assert.equal(health.status, 200);
    const info = JSON.parse(health.body);
    assert.equal(info.ok, true);
    assert.equal(info.name, "office-test");
    assert.equal(info.floating, false);
    assert.match(health.headers["content-security-policy"], /default-src 'self'/);
    assert.equal(health.headers["x-content-type-options"], "nosniff");
    assert.equal(health.headers["x-frame-options"], "DENY");
    assert.equal(health.headers["cross-origin-resource-policy"], "same-origin");

    const state = await request(server, "/api/state");
    assert.equal(state.status, 200);
    assert.deepEqual(JSON.parse(state.body).agents, []);

    for (const path of ["/", "/index.html"]) {
      const page = await request(server, path);
      assert.equal(page.status, 200);
      assert.match(page.headers["content-type"], /text\/html/);
      assert.match(page.body, /OpenCode Office/);
    }
    for (const path of ["/mini", "/mini/"]) {
      const mini = await request(server, path);
      assert.equal(mini.status, 200);
      assert.match(mini.body, /mini\.js/);
    }
    const missing = await request(server, "/does-not-exist");
    assert.equal(missing.status, 404);
    const malformed = await request(server, "/%E0%A4%A");
    assert.equal(malformed.status, 400);
    const wrongMethod = await request(server, "/api/state", { method: "POST" });
    assert.equal(wrongMethod.status, 405);
  });
});

test("rejects non-loopback Host headers (DNS rebinding protection)", async () => {
  await withServer({}, async ({ state, server }) => {
    state.applyEvent({
      type: "session.created",
      data: { sessionID: "s1", title: "Secret title", agent: "build", model: MODEL },
    });
    const badHosts = [`evil.example:${server.port}`, "evil.example", `127.0.0.1.evil.example:${server.port}`];
    for (const host of badHosts) {
      for (const path of ["/api/state", "/api/health", "/", "/api/events"]) {
        const res = await request(server, path, { headers: { Host: host } });
        assert.equal(res.status, 403, `${path} with Host ${host}`);
        assert.doesNotMatch(res.body, /Secret title/);
      }
    }
    const localhost = await request(server, "/api/health", { headers: { Host: `localhost:${server.port}` } });
    assert.equal(localhost.status, 200);
    const loopback = await request(server, "/api/health", { headers: { Host: `127.0.0.1:${server.port}` } });
    assert.equal(loopback.status, 200);
  });
});

test("rejects cross-site POST /api/floating and accepts same-origin or curl", async () => {
  let calls = 0;
  await withServer(
    {
      floatingAvailable: true,
      onOpenFloating: async () => {
        calls += 1;
        return { url: "http://127.0.0.1/mini?floating=1", width: 400, height: 340 };
      },
    },
    async ({ server }) => {
      const origin = `http://127.0.0.1:${server.port}`;

      const crossSite = await request(server, "/api/floating", {
        method: "POST",
        headers: { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
      });
      assert.equal(crossSite.status, 403);
      assert.equal(calls, 0);

      const crossSiteNoOrigin = await request(server, "/api/floating", {
        method: "POST",
        headers: { "Sec-Fetch-Site": "cross-site" },
      });
      assert.equal(crossSiteNoOrigin.status, 403);
      assert.equal(calls, 0);

      const wrongOrigin = await request(server, "/api/floating", {
        method: "POST",
        headers: { Origin: "http://localhost:1", "Fetch-Site": "same-origin" },
      });
      assert.equal(wrongOrigin.status, 403);
      assert.equal(calls, 0);

      const sameOrigin = await request(server, "/api/floating", {
        method: "POST",
        headers: { Origin: origin, "Sec-Fetch-Site": "same-origin" },
      });
      assert.equal(sameOrigin.status, 200);
      assert.equal(calls, 1);
      assert.equal(JSON.parse(sameOrigin.body).ok, true);

      const curl = await request(server, "/api/floating", { method: "POST" });
      assert.equal(curl.status, 200);
      assert.equal(calls, 2);

      const wrongMethod = await request(server, "/api/floating");
      assert.equal(wrongMethod.status, 405);
    },
  );
});

test("floating endpoint reports unavailable platforms and launcher errors", async () => {
  await withServer({ floatingAvailable: false, onOpenFloating: async () => ({}) }, async ({ server }) => {
    const res = await request(server, "/api/floating", { method: "POST" });
    assert.equal(res.status, 501);
    assert.match(JSON.parse(res.body).error, /Windows/);
  });

  await withServer(
    {
      floatingAvailable: true,
      onOpenFloating: async () => {
        throw new Error("Chrome or Edge was not found");
      },
    },
    async ({ server }) => {
      const res = await request(server, "/api/floating", { method: "POST" });
      assert.equal(res.status, 500);
      assert.match(JSON.parse(res.body).error, /Chrome or Edge/);
    },
  );
});

test("POST /api/ingest normalizes hook payloads and rejects cross-site or oversized requests", async () => {
  await withServer({}, async ({ state, server }) => {
    const payload = {
      source: "claude",
      payload: {
        hook_event_name: "SessionStart",
        session_id: "ing-1",
        cwd: "/work/demo",
      },
    };

    const crossSite = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
      body: JSON.stringify(payload),
    });
    assert.equal(crossSite.status, 403);
    assert.equal(state.snapshot().agents.length, 0);

    const malformed = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    assert.equal(malformed.status, 400);

    const ok = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(ok.status, 200);
    const okBody = JSON.parse(ok.body);
    assert.equal(okBody.ok, true);
    assert.equal(okBody.source, "claude");
    assert.ok(okBody.applied >= 1);

    const prompt = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "claude",
        payload: {
          hook_event_name: "UserPromptSubmit",
          session_id: "ing-1",
          prompt: "Investigate the build failure",
        },
      }),
    });
    assert.equal(prompt.status, 200);
    const tool = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "claude",
        payload: {
          hook_event_name: "PreToolUse",
          session_id: "ing-1",
          tool_name: "Bash",
          tool_input: { command: "npm run build" },
          tool_use_id: "toolu_ing",
        },
      }),
    });
    assert.equal(tool.status, 200);

    const snap = state.snapshot();
    assert.equal(snap.agents.length, 1);
    const agent = snap.agents[0];
    assert.equal(agent.id, "claude:ing-1");
    assert.equal(agent.source, "claude");
    assert.equal(agent.activity, "shell");
    assert.equal(agent.currentTool.target, "npm run build");
    assert.equal(agent.title, "Investigate the build failure");

    const wrongMethod = await request(server, "/api/ingest");
    assert.equal(wrongMethod.status, 405);

    const tooBig = await request(server, "/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: "generic", padding: "x".repeat(300 * 1024) }),
    });
    assert.equal(tooBig.status, 413);
  });
});

test("SSE stream sends an initial snapshot and coalesced updates", async () => {
  await withServer({}, async ({ state, server }) => {
    const events = [];
    await new Promise((resolve, reject) => {
      let sent = false;
      const req = http.get({ host: "127.0.0.1", port: server.port, path: "/api/events" }, (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(res.headers["content-type"], /text\/event-stream/);
        res.setEncoding("utf8");
        let buffer = "";
        res.on("data", (chunk) => {
          buffer += chunk;
          let index;
          while ((index = buffer.indexOf("\n\n")) !== -1) {
            const block = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            const eventName = /^event:\s*(.+)$/m.exec(block)?.[1];
            const dataLine = /^data:\s*(.+)$/m.exec(block)?.[1];
            if (!eventName || !dataLine) continue;
            events.push({ event: eventName, data: JSON.parse(dataLine) });
            if (events.length === 1 && !sent) {
              sent = true;
              state.applyEvent({
                type: "session.created",
                data: { sessionID: "s1", title: "Streamed", agent: "build", model: MODEL },
              });
              state.applyEvent({ type: "session.status", data: { sessionID: "s1", status: { type: "busy" } } });
            }
            if (events.length >= 2) {
              req.destroy();
              resolve();
            }
          }
        });
      });
      const timer = setTimeout(() => {
        req.destroy();
        reject(new Error("SSE test timed out"));
      }, 4000);
      timer.unref?.();
      req.on("error", (error) => {
        if (error.code !== "ECONNRESET") reject(error);
      });
      req.on("close", () => clearTimeout(timer));
    });
    assert.equal(events[0].event, "snapshot");
    assert.equal(events[0].data.agents.length, 0);
    assert.equal(events[1].event, "update");
    assert.equal(events[1].data.agents.length, 1);
    assert.equal(events[1].data.agents[0].title, "Streamed");
    assert.equal(events[1].data.agents[0].status, "busy");
  });
});
