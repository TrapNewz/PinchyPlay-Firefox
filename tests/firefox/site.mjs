// The pretend YouTube: same addresses, element names and variables as the real
// one, and none of its code. It also writes down every request it gets.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";

/** A small gradient picture, a different color for each video. */
function picture(id, width, height) {
  const hue = [...id].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % 360;
  const color = (h, light) => [0, 8, 4].map((n) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (light - 0.6 * Math.min(light, 1 - light) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  });
  const [a, b] = [color(hue, 0.55), color((hue + 40) % 360, 0.25)];
  const rows = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0, i = 0; y < height; y++) {
    rows[i++] = 0;
    for (let x = 0; x < width; x++) {
      const mix = (x / width + y / height) / 2;
      const ring = Math.hypot(x - width * 0.7, y - height * 0.45) < height * 0.25 ? 40 : 0;
      for (let c = 0; c < 3; c++) rows[i++] = Math.min(255, a[c] * (1 - mix) + b[c] * mix + ring);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** What YouTube says about a video, with ads in it. */
const PLAYER = {
  from: "server",
  videoDetails: { title: "A video" },
  adPlacements: [{ adPlacementRenderer: { kind: "START" } }],
  adSlots: [{ adSlotRenderer: {} }],
};

const PAGE = readFileSync(join(import.meta.dirname, "youtube.html"), "utf8");

export async function openSite() {
  const temp = mkdtempSync(join(tmpdir(), "rusttube-site-"));
  const [key, cert] = [join(temp, "key.pem"), join(temp, "cert.pem")];
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "2",
    "-subj", "/CN=www.youtube.com", "-addext", "subjectAltName=DNS:*.youtube.com,DNS:*.ytimg.com,DNS:*.ggpht.com,DNS:*.g.doubleclick.net,DNS:ublockorigin.github.io,DNS:ublockorigin.pages.dev,DNS:cdn.jsdelivr.net",
    "-keyout", key, "-out", cert,
  ], { stdio: "ignore" });

  const seen = [];
  /** Filter lists this site hands out, by file name. */
  const lists = {};
  const connections = [];
  const site = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, response) => {
    const url = new URL(request.url, `https://${request.headers.host}`);
    seen.push(`${request.method} ${url.href}`);
    const send = (type, body, status = 200) => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      response.end(body);
    };
    if (url.host === "i.ytimg.com") {
      const id = url.pathname.split("/")[2] ?? "";
      const small = url.pathname.includes("mqdefault");
      return send("image/png", picture(id, small ? 320 : 640, small ? 180 : 360));
    }
    if (url.host === "googleads.g.doubleclick.net") {
      response.setHeader("access-control-allow-origin", "*");
      return send("application/json", "{}");
    }
    if (url.host === "ublockorigin.github.io") {
      response.setHeader("access-control-allow-origin", "*");
      const list = lists[url.pathname.split("/").at(-1)];
      return list === undefined ? send("text/html", "<h1>Not here</h1>", 404) : send("text/plain; charset=utf-8", list);
    }
    if (url.host !== "www.youtube.com") return send("text/plain", "", 404);
    if (url.pathname === "/youtubei/v1/player") return send("application/json", JSON.stringify(PLAYER));
    if (url.pathname.startsWith("/youtubei/") || url.pathname.startsWith("/api/")) {
      return send("application/json", JSON.stringify({ from: "server" }));
    }
    if (url.pathname.endsWith("_204")) return send("text/plain", "", 204);
    // YouTube allows no script strings, so the extension must not use any.
    response.setHeader("content-security-policy", "require-trusted-types-for 'script'");
    return send("text/html; charset=utf-8", PAGE);
  });
  site.on("secureConnection", (socket) => connections.push(socket.servername));
  await new Promise((done) => site.listen(0, "127.0.0.1", done));

  return {
    port: site.address().port,
    seen,
    lists,
    connections,
    forget: () => ((seen.length = 0), (connections.length = 0)),
    close() {
      site.closeAllConnections();
      site.close();
      rmSync(temp, { recursive: true, force: true });
    },
  };
}
