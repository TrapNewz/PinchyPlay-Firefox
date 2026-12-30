// How long Firefox works on a long page, with and without PinchyPlay:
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
  const runs = {};
  const measure = async (name) => {
    await firefox.go(`https://www.youtube.com/?n=${videos}`);
    // The first two are for warming up.
    for (let i = 0; i < 9; i++) {
      const run = await firefox.runAsync(MEASURE);
      if (i > 1) (runs[name] ??= []).push(run);
    }
  };
  await firefox.install(xpi);
  const youtube = await firefox.current();
  const popup = await firefox.tab();
  await firefox.show(popup);
  await firefox.go(POPUP);
  await firefox.until("return document.body.hasAttribute('ready')", "the settings");
  const set = async (changes) => {
    await firefox.show(popup);
    await firefox.runAsync("browser.runtime.sendMessage({ change: arguments[0] }).then(arguments[1])", changes);
    await firefox.show(youtube);
  };
  // In turns, so that a computer that is busy for a moment slows down all of them.
  const ways = {
    "YouTube alone": { on: false },
    PinchyPlay: { on: true, skipOffscreen: true, motion: "expressive" },
    "PinchyPlay, no animation": { on: true, skipOffscreen: true, motion: "off" },
    "PinchyPlay, drawing everything": { on: true, skipOffscreen: false, motion: "expressive" },
  };
  for (let round = 0; round < 6; round++) {
    for (const [name, settings] of Object.entries(ways)) {
      await set(settings);
      await measure(name);
    }
  }
  const ms = (name, pick) => `${median(runs[name].map(pick)).toFixed(1)} ms`;
  console.log(`${videos} videos on the page, middle of ${runs.PinchyPlay.length} runs`);
  console.table(
    Object.fromEntries(
      Object.keys(ways).map((name) => [
        name,
        {
          "page: layout": ms(name, (r) => r.drawn[0]),
          "page: until shown": ms(name, (r) => r.drawn[1]),
          "window resized: layout": ms(name, (r) => r.resized[0]),
        },
      ]),
    ),
  );
} finally {
  await firefox.close();
  site.close();
}
