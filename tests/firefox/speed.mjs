// How long Firefox works on a long page, with and without RustTube:
//   node tests/firefox/speed.mjs [videos on the page]
// The page is the pretend YouTube. It shows what skipping off-screen videos
// saves; it cannot say how many seconds the real site takes.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openFirefox, POPUP } from "./browser.mjs";
import { openSite } from "./site.mjs";

const videos = process.argv[2] ?? 300;
const dist = join(import.meta.dirname, "../../dist");
const xpi = join(dist, readdirSync(dist).find((name) => name.endsWith(".xpi")));
const median = (numbers) => numbers.toSorted((a, b) => a - b)[numbers.length >> 1];

const MEASURE = `
  const done = arguments[0];
  const frame = () => new Promise(requestAnimationFrame);
  const time = async (work) => {
    await frame(); await frame();
    const start = performance.now();
    work();
    document.body.offsetHeight;
    const laidOut = performance.now() - start;
    await frame(); await frame();
    return [laidOut, performance.now() - start];
  };
  (async () => {
    const page = window.wrappedJSObject ?? window;
    const drawn = await time(() => page.draw());
    const resized = await time(() => (document.querySelector("ytd-page-manager").style.width = Math.random() * 200 + 900 + "px"));
    done({ drawn, resized });
  })();
`;

const site = await openSite();
const firefox = await openFirefox({ site });
try {
  const results = {};
  const measure = async (name) => {
    await firefox.go(`https://www.youtube.com/?n=${videos}`);
    const runs = [];
    for (let i = 0; i < 12; i++) runs.push(await firefox.runAsync(MEASURE));
    const ms = (pick) => `${median(runs.slice(2).map(pick)).toFixed(1)} ms`;
    results[name] = {
      "page: layout": ms((r) => r.drawn[0]),
      "page: until shown": ms((r) => r.drawn[1]),
      "window resized: layout": ms((r) => r.resized[0]),
    };
  };
  await measure("YouTube alone");
  await firefox.install(xpi);
  await measure("RustTube");
  const youtube = await firefox.current();
  const popup = await firefox.tab();
  await firefox.show(popup);
  await firefox.go(POPUP);
  await firefox.until("return document.body.hasAttribute('ready')", "the settings");
  await firefox.run("document.querySelector('[data-setting=skipOffscreen]').click()");
  await new Promise((done) => setTimeout(done, 500));
  await firefox.show(youtube);
  await measure("RustTube, drawing everything");
  console.log(`${videos} videos on the page`);
  console.table(results);
} finally {
  await firefox.close();
  site.close();
}
