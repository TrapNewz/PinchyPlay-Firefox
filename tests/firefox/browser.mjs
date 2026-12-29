// A throwaway Firefox. YouTube's addresses lead to the pretend one in site.mjs.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ID = "rusttube@trapnewz";
const UUID = "0c8a1f7e-3b52-4b7e-9d0c-5f5a2f7e1c11";
export const POPUP = `moz-extension://${UUID}/popup.html`;

const freePort = async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  return port;
};

export async function openFirefox({ site, prefs = {}, size = [1440, 900] }) {
  const port = await freePort();
  const marionette = await freePort();
  const temp = mkdtempSync(join(tmpdir(), "rusttube-"));
  const driver = spawn(
    process.env.GECKODRIVER ?? "geckodriver",
    ["--port", port, "--marionette-port", marionette, "--profile-root", temp, "--allow-system-access"],
    { stdio: ["ignore", "ignore", "ignore"], env: { ...process.env, MOZ_HEADLESS_WIDTH: size[0], MOZ_HEADLESS_HEIGHT: size[1] } },
  );

  const call = async (method, path, body) => {
    const reply = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const { value } = await reply.json();
    if (!reply.ok) throw new Error(`${path}: ${value.error}: ${value.message}`);
    return value;
  };
  for (let i = 0; ; i++) {
    try {
      await call("GET", "/status");
      break;
    } catch (error) {
      if (i > 100) throw error;
      await new Promise((done) => setTimeout(done, 50));
    }
  }

  const { sessionId } = await call("POST", "/session", {
    capabilities: {
      alwaysMatch: {
        acceptInsecureCerts: true,
        proxy: { proxyType: "direct" },
        "moz:firefoxOptions": {
          binary: process.env.FIREFOX,
          args: ["-headless", `--width=${size[0]}`, `--height=${size[1]}`],
          prefs: {
            "extensions.webextensions.uuids": JSON.stringify({ [ID]: UUID }),
            "ui.systemUsesDarkTheme": 1,
            // YouTube's addresses lead to this computer.
            "network.dns.localDomains": [
              "www.youtube.com", "i.ytimg.com", "yt3.ggpht.com", "googleads.g.doubleclick.net",
              "ublockorigin.github.io", "ublockorigin.pages.dev", "cdn.jsdelivr.net",
            ].join(),
            "network.socket.forcePort": `443=${site.port}`,
            // geckodriver turns early connections off, people have them on.
            "network.http.speculative-parallel-limit": 20,
            ...prefs,
          },
        },
      },
    },
  });
  const at = `/session/${sessionId}`;
  const run = (script, ...args) => call("POST", `${at}/execute/sync`, { script, args });
  return {
    run,
    go: (url) => call("POST", `${at}/url`, { url }),
    reload: () => call("POST", `${at}/refresh`, {}),
    runAsync: (script, ...args) => call("POST", `${at}/execute/async`, { script, args }),
    install: (path) => call("POST", `${at}/moz/addon/install`, { path, temporary: true }),
    picture: async (file) => writeFileSync(file, Buffer.from(await call("GET", `${at}/screenshot`), "base64")),
    resize: (width, height) => call("POST", `${at}/window/rect`, { width, height }),
    /** Waits until the script gives something true, and returns it. */
    async until(script, what, ...args) {
      const end = Date.now() + 5000;
      for (;;) {
        const value = await run(script, ...args);
        if (value) return value;
        if (Date.now() > end) throw new Error(`Waited 5 s for: ${what}`);
        await new Promise((done) => setTimeout(done, 40));
      }
    },
    /** A real mouse, for :hover and :active. */
    mouse: (selector, type = "pointerMove") =>
      call("POST", `${at}/actions`, {
        actions: [
          {
            type: "pointer",
            id: "mouse",
            parameters: { pointerType: "mouse" },
            actions: [
              { type: "pointerMove", duration: 0, x: 0, y: 0, origin: selector },
              ...(type === "pointerMove" ? [] : [{ type, button: 0 }]),
            ],
          },
        ],
      }),
    tab: () => call("POST", `${at}/window/new`, { type: "tab" }).then((tab) => tab.handle),
    current: () => call("GET", `${at}/window`),
    show: (handle) => call("POST", `${at}/window`, { handle }),
    find: (css) => call("POST", `${at}/element`, { using: "css selector", value: css }),
    async close() {
      await call("DELETE", at).catch(() => {});
      driver.kill();
      rmSync(temp, { recursive: true, force: true });
    },
  };
}
