// Needs Firefox and geckodriver; see "Testing" in the README.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { openFirefox, POPUP } from "./browser.mjs";
import { openSite } from "./site.mjs";

const HOME = "https://www.youtube.com/";
const dist = join(import.meta.dirname, "../../dist");
const xpi = join(dist, readdirSync(dist).find((name) => name.endsWith(".xpi")));

let site;
let firefox;
let youtube;
let popup;

const style = (selector, property) =>
  firefox.run("return getComputedStyle(document.querySelector(arguments[0]))[arguments[1]]", selector, property);

/** Clicks something in the settings window, then goes back to YouTube. */
async function choose(selector) {
  await firefox.show(popup);
  await firefox.run("document.querySelector(arguments[0]).click()", selector);
  await firefox.show(youtube);
}

before(async () => {
  site = await openSite();
  firefox = await openFirefox({ site });
  youtube = await firefox.current();
  await firefox.go(HOME);
  await firefox.install(xpi);
});
after(async () => {
  await firefox?.close();
  site?.close();
});

test("a page that was already open gets the style", async () => {
  await firefox.until("return getComputedStyle(document.documentElement).getPropertyValue('--rt-primary')", "the style");
});

test("a new page has the style before it draws anything", async () => {
  await firefox.go(HOME);
  assert.match(await firefox.run("return styledAtStart"), /^#/);
  assert.equal(await style("ytd-app", "backgroundColor"), await style("html", "backgroundColor"));
  assert.equal(await style("#promo", "display"), "none");
  assert.equal(await style("#shorts", "display"), "block");
  assert.equal(await style("ytd-rich-item-renderer", "contentVisibility"), "auto");
});

test("Google's font replaces YouTube's, which is never downloaded", async () => {
  site.forget();
  await firefox.go(HOME);
  const fonts = await firefox.runAsync(
    "const done = arguments[0]; document.fonts.ready.then(() => done([...document.fonts].map((f) => `${f.family} ${f.weight} ${f.status}`)))",
  );
  assert.match(fonts.join(), /Roboto"? 1 1000 loaded/);
  assert.ok(!site.seen.some((request) => request.includes("roboto")));
});

test("usage reports are answered here, everything else gets through", async () => {
  await firefox.go(HOME);
  site.forget();
  const replies = await firefox.runAsync(`
    const done = arguments[0];
    const ask = async (path) => {
      const reply = await fetch(path, { method: "POST", body: "{}" });
      return [reply.status, await reply.json()];
    };
    Promise.all(["/youtubei/v1/log_event?alt=json", "/youtubei/v1/next", "/api/stats/watchtime"].map(ask))
      .then(done, (error) => done(String(error)));
  `);
  assert.deepEqual(replies, [[200, {}], [200, { from: "server" }], [200, { from: "server" }]]);
  assert.ok(!site.seen.some((request) => request.includes("log_event")));
});

// What a page looks like to someone who watches: is there an ad anywhere?
const LOOK_FOR_ADS = `
  const done = arguments[0];
  const ask = (path) => fetch(path, { method: "POST", body: "{}" }).then((reply) => reply.json());
  const askOldWay = (path) => new Promise((resolve) => {
    const request = new XMLHttpRequest();
    request.open("POST", path);
    request.onload = () => resolve(JSON.parse(request.responseText));
    request.send("{}");
  });
  const ads = (data) => ["adPlacements", "playerAds", "adSlots"].filter((key) => data[key] !== undefined);
  (async () => {
    const [fetched, requested] = [await ask("/youtubei/v1/player?a=1"), await askOldWay("/youtubei/v1/player?b=1")];
    done({
      first: ads(ytInitialPlayerResponse),
      fetched: ads(fetched),
      requested: ads(requested),
      titles: [ytInitialPlayerResponse, fetched, requested].map((data) => data.videoDetails.title),
      tracker: await fetch("https://googleads.g.doubleclick.net/pagead/id").then(() => "answered", () => "blocked"),
      inList: getComputedStyle(document.querySelector("#ad")).display,
    });
  })().catch((error) => done(String(error)));
`;

test("uBlock's filters take the ads out and leave the video in", async () => {
  await firefox.go(HOME);
  assert.deepEqual(await firefox.runAsync(LOOK_FOR_ADS), {
    first: [],
    fetched: [],
    requested: [],
    titles: ["A video", "A video", "A video"],
    tracker: "blocked",
    inList: "none",
  });
  assert.ok(!site.seen.some((request) => request.includes("doubleclick")));
});

test("the line at the top shows while the next page loads", async () => {
  await firefox.go(`${HOME}?wait=600`);
  await firefox.run("document.querySelector('a[href^=\"/watch\"]').click()");
  await firefox.until("return document.querySelector('#rt-wait[on]')", "the line");
  await firefox.until("return location.pathname === '/watch' && !document.querySelector('#rt-wait[on]')", "the line to go");
  await firefox.until("return !document.documentElement.hasAttribute('rt-arrived')", "the page to settle");
});

test("small things move: the like button, the player's buttons and its controls", async () => {
  await firefox.go(`${HOME}watch?v=vid1aaaaaaa`);
  await firefox.run("document.querySelector('#like').click()");
  assert.equal(await style("#like > div", "animationName"), "rt-like");

  assert.equal(await style(".ytp-play-button svg", "scale"), "none");
  await firefox.mouse(await firefox.find(".ytp-play-button"));
  await firefox.until("return getComputedStyle(document.querySelector('.ytp-play-button svg')).scale === '1.14'", "the button to grow");

  await firefox.run("document.querySelector('#movie_player').classList.add('ytp-autohide')");
  await firefox.until("return getComputedStyle(document.querySelector('.ytp-chrome-bottom')).translate === '0px 14px'", "the controls to leave");
});

test("a thumbnail grows where it is", async () => {
  await firefox.go(HOME);
  const middle = `const box = document.querySelector(".ytThumbnailViewModelImage").getBoundingClientRect();
    return [box.x + box.width / 2, box.y + box.height / 2, box.width].map(Math.round)`;
  await new Promise((done) => setTimeout(done, 800));
  const [x, y, width] = await firefox.run(middle);
  await firefox.mouse(await firefox.find(".ytThumbnailViewModelImage"));
  await new Promise((done) => setTimeout(done, 800));
  const [x2, y2, width2] = await firefox.run(middle);
  assert.ok(width2 > width, `${width2} is not more than ${width}`);
  assert.ok(Math.abs(x2 - x) <= 1 && Math.abs(y2 - y) <= 1, `moved from ${x},${y} to ${x2},${y2}`);
});

test("new names for YouTube's colors are learned from the page", async () => {
  await firefox.go(HOME);
  const surface = await style("ytd-app", "backgroundColor");
  assert.notEqual(surface, "rgb(15, 15, 15)");
  site.state.renamed = true;
  try {
    await firefox.go(HOME);
    await firefox.until("return getComputedStyle(document.querySelector('ytd-app')).backgroundColor === arguments[0]", "the color", surface);
    await firefox.go(HOME);
    assert.equal(await style("ytd-app", "backgroundColor"), surface);
  } finally {
    site.state.renamed = false;
  }
  await firefox.go(HOME);
  await firefox.until("return getComputedStyle(document.querySelector('ytd-app')).backgroundColor === arguments[0]", "the color", surface);
});

test("what YouTube draws in its player itself is not painted over", async () => {
  await firefox.go(`${HOME}watch?v=vid1aaaaaaa`);
  await firefox.run("(window.wrappedJSObject ?? window).openPlayerParts()");
  assert.equal(await style(".ytp-decorated-scrubber-container .ytp-scrubber-button", "backgroundColor"), "rgba(0, 0, 0, 0)");
  assert.match(await style(".ytp-contextmenu .ytp-menuitem-toggle-checkbox", "backgroundImage"), /svg/);
  // The switches in the settings menu are ours, and their knob stands out.
  assert.notEqual(await style(".ytp-settings-menu .ytp-menuitem-toggle-checkbox", "backgroundColor"), "rgb(225, 0, 45)");
});

test("settings change an open page at once", async () => {
  popup = await firefox.tab();
  await firefox.show(popup);
  await firefox.go(POPUP);
  await firefox.until("return document.body.hasAttribute('ready')", "the settings");
  await firefox.show(youtube);
  await firefox.go(HOME);

  await choose('[value="mocha"]');
  await firefox.until("return getComputedStyle(document.querySelector('ytd-app')).backgroundColor === 'rgb(30, 30, 46)'", "Mocha");
  await choose('[data-setting="hideShorts"]');
  await firefox.until("return getComputedStyle(document.querySelector('#shorts')).display === 'none'", "Shorts to go");
  await choose('[data-setting="hideShorts"]');
  await firefox.until("return getComputedStyle(document.querySelector('#shorts')).display === 'block'", "Shorts to return");
  await choose('[value="off"]');
  await firefox.until("return getComputedStyle(document.querySelector('ytd-rich-item-renderer')).animationName === 'none'", "the animation to stop");
  await choose('[value="expressive"]');
});

test("small thumbnails are the ones that get downloaded", async () => {
  await choose('[data-setting="smallThumbnails"]');
  await firefox.show(popup);
  await firefox.until("return document.querySelector('[data-setting=smallThumbnails]').checked", "the switch");
  await firefox.show(youtube);
  site.forget();
  await firefox.go(HOME);
  await firefox.until("return document.images[0].naturalWidth === 320", "a small picture");
  assert.ok(!site.seen.some((request) => request.includes("hq720")));
  await choose('[data-setting="smallThumbnails"]');
});

test("the color can follow the video", async () => {
  await choose('[value="video"]');
  const color = () => firefox.run("return getComputedStyle(document.documentElement).getPropertyValue('--rt-primary')");
  for (const id of ["vid1aaaaaaa", "vid5aaaaaaa"]) {
    const before = await color();
    await firefox.go(`${HOME}watch?v=${id}`);
    await firefox.until(
      "return getComputedStyle(document.documentElement).getPropertyValue('--rt-primary') !== arguments[0]",
      "another color",
      before,
    );
  }
});

test("the color is that of the video someone is looking at", async () => {
  const ask = (script, ...args) => firefox.runAsync(`const [${args.map((_, i) => `a${i}, `).join("")}done] = arguments; (async () => { ${script} })().then(done, (e) => done(String(e)))`, ...args);
  const color = async () => {
    await firefox.show(popup);
    return ask("return (await browser.runtime.sendMessage('popup')).settings.video");
  };
  /** Waits for the color to settle, with the YouTube tab in front. */
  const settled = async (work) => {
    await work();
    await new Promise((done) => setTimeout(done, 500));
    return color();
  };
  const watched = await settled(() => firefox.show(youtube).then(() => firefox.go(`${HOME}watch?v=vid1aaaaaaa`)));

  await firefox.show(youtube);
  const short = await settled(() => firefox.go(`${HOME}shorts/vid5aaaaaaa`));
  assert.notEqual(short, watched);
  await firefox.show(youtube);
  assert.notEqual(await settled(() => firefox.go(`${HOME}live/vid7aaaaaaa`)), short);

  await firefox.show(youtube);
  assert.equal(await settled(() => firefox.go(`${HOME}watch?v=vid1aaaaaaa`)), watched);
  // A second video opens in the background, then someone goes there and back.
  const go = "const tabs = await browser.tabs.query({ url: a0 }); await browser.tabs.update(tabs[0].id, { active: true }); await new Promise((r) => setTimeout(r, 500)); return (await browser.runtime.sendMessage('popup')).settings.video;";
  const inBackground = await ask(
    "const [front] = await browser.tabs.query({ url: a0 + 'watch?v=vid1*' }); await browser.tabs.update(front.id, { active: true }); await browser.tabs.create({ url: a0 + 'watch?v=vid5aaaaaaa', active: false }); await new Promise((r) => setTimeout(r, 900)); return (await browser.runtime.sendMessage('popup')).settings.video;",
    HOME,
  );
  assert.equal(inBackground, watched);
  assert.equal(await ask(go, `${HOME}watch?v=vid5*`), short);
  assert.equal(await ask(go, `${HOME}watch?v=vid1*`), watched);
  await ask("for (const tab of await browser.tabs.query({ url: a0 + 'watch?v=vid5*' })) await browser.tabs.remove(tab.id)", HOME);
  await firefox.show(youtube);
});

test("switches pressed right after each other all stay the way they were left", async () => {
  await firefox.show(popup);
  const keys = ["font", "hideShorts", "noGlow", "font"];
  await firefox.run("for (const key of arguments[0]) document.querySelector(`[data-setting=${key}]`).click()", keys);
  await new Promise((done) => setTimeout(done, 500));
  const read = "return ['font', 'hideShorts', 'noGlow'].map((key) => document.querySelector(`[data-setting=${key}]`).checked)";
  assert.deepEqual(await firefox.run(read), [true, true, false]);
  await firefox.reload();
  await firefox.until("return document.body.hasAttribute('ready')", "the settings");
  assert.deepEqual(await firefox.run(read), [true, true, false]);
  await firefox.run("for (const key of ['hideShorts', 'noGlow']) document.querySelector(`[data-setting=${key}]`).click()");
  await firefox.show(youtube);
});

test("new filters are fetched and work at once", async () => {
  const update = async () => {
    await firefox.show(popup);
    await firefox.run("document.querySelector('#update').click()");
    await firefox.until("return document.querySelector('#update').textContent === 'Update'", "the update");
    const text = await firefox.run("return document.querySelector('#filters').textContent");
    await firefox.show(youtube);
    return text;
  };
  await firefox.go(HOME);
  assert.notEqual(await style("#logo", "display"), "none");

  // Only this one list can be had. The others stay as they are.
  site.lists["quick-fixes.min.txt"] = "! Title: Quick fixes\n! Expires: 12 hours\nyoutube.com###logo\nyoutube.com###guide:has-text(/shorts/gi)\n" +
    // Two that nobody can read. They must not take the others with them.
    "youtube.com##.a:not(..b)\nyoutube.com##.c:not(..d):has-text(x)\nyoutube.com##.e:has-text(/(/)\n" +
    // One that belongs beside the page, not in it.
    "youtube.com##+js(remove-class, avatar, .avatar)\n";
  assert.match(await update(), /Could not update/);
  await firefox.until("return getComputedStyle(document.querySelector('#logo')).display === 'none'", "the new filter");
  await firefox.until("return getComputedStyle(document.querySelector('#guide')).display === 'none'", "the filter that reads text");
  assert.equal(await style("#ad", "display"), "none");
  await firefox.go(HOME);
  await firefox.until("return getComputedStyle(document.querySelector('#guide')).display === 'none'", "the text filter, again");
  await firefox.until("return !document.querySelector('.avatar')", "the scriptlet beside the page");
  assert.deepEqual((await firefox.runAsync(LOOK_FOR_ADS)).fetched, []);

  // An error page in place of a list changes nothing.
  site.lists["quick-fixes.min.txt"] = "<html>Sorry</html>";
  assert.match(await update(), /Could not update/);
  assert.equal(await style("#logo", "display"), "none");

  for (const name of ["filters", "quick-fixes", "privacy", "unbreak", "badware"]) site.lists[`${name}.min.txt`] = "! Title: Empty\n";
  site.lists["easylist.txt"] = site.lists["easyprivacy.txt"] = "[Adblock Plus 2.0]\n";
  assert.match(await update(), /Checked just now/);
  await firefox.until("return getComputedStyle(document.querySelector('#logo')).display !== 'none'", "the filter to go");
});

test("switched off, YouTube looks and works like YouTube", async () => {
  await firefox.go(HOME);
  await choose('[data-setting="on"]');
  await firefox.until("return !getComputedStyle(document.documentElement).getPropertyValue('--rt-primary')", "the style to go");
  assert.equal(await style("ytd-app", "backgroundColor"), "rgb(15, 15, 15)");
  assert.equal(await style("#promo", "display"), "block");
  await firefox.go(HOME);
  assert.equal(await firefox.run("return styledAtStart"), "");
  site.forget();
  await firefox.runAsync("const done = arguments[0]; fetch('/youtubei/v1/log_event', { method: 'POST' }).then(() => done())");
  assert.ok(site.seen.some((request) => request.includes("log_event")));

  await choose('[data-setting="on"]');
  await firefox.until("return getComputedStyle(document.documentElement).getPropertyValue('--rt-primary')", "the style to return");
});

test("with the ad blocker off, the ads are there", async () => {
  await choose('[data-setting="blockAds"]');
  await firefox.until("return getComputedStyle(document.querySelector('#ad')).display !== 'none'", "the ad in the list");
  await firefox.go(HOME);
  assert.deepEqual(await firefox.runAsync(LOOK_FOR_ADS), {
    first: ["adPlacements", "playerAds", "adSlots"],
    fetched: ["adPlacements", "adSlots"],
    requested: ["adPlacements", "adSlots"],
    titles: ["A video", "A video", "A video"],
    tracker: "answered",
    inList: "block",
  });
  await choose('[data-setting="blockAds"]');
});

test("usage reports have their own switch, also while ads are blocked", async () => {
  const report = "const done = arguments[0]; fetch('/youtubei/v1/log_event', { method: 'POST' }).then((r) => r.json()).then(done)";
  await firefox.go(HOME);
  assert.deepEqual(await firefox.runAsync(report), {});
  await choose('[data-setting="stopReports"]');
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual(await firefox.runAsync(report), { from: "server" });
  await choose('[data-setting="stopReports"]');
});

test("choices are still there when the settings open again", async () => {
  await firefox.show(popup);
  await firefox.reload();
  await firefox.until("return document.querySelector('[value=video]')?.checked", "the saved color");
  assert.equal(await firefox.run("return document.querySelectorAll('.swatch').length"), 8);
});

test("a fresh Firefox: early connections, and no movement for people who asked for less", async () => {
  const calm = await openFirefox({ site, prefs: { "ui.prefersReducedMotion": 1 } });
  try {
    await calm.install(xpi);
    site.forget();
    await calm.go(`${HOME}?n=0`);
    await calm.until("return document.readyState === 'complete'", "the page");
    // This page has no pictures, so only PinchyPlay can have asked for these.
    for (const host of ["i.ytimg.com", "yt3.ggpht.com"]) {
      assert.ok(site.connections.includes(host), `${host} is not among ${site.connections}`);
    }
    await calm.go(HOME);
    assert.equal(
      await calm.run("return getComputedStyle(document.querySelector('ytd-rich-item-renderer')).animationName"),
      "none",
    );
  } finally {
    await calm.close();
  }
});
