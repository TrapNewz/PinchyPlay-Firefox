"use strict";

const SITE = "https://www.youtube.com/*";
const REPORTS = [
  "https://www.youtube.com/youtubei/v1/log_event*",
  "https://www.youtube.com/error_204*",
  "https://www.youtube.com/csi_204*",
];
const PICTURES = ["https://i.ytimg.com/vi/*", "https://i.ytimg.com/vi_webp/*"];
// Every address in the manifest. HOSTS in filters.rs is the same list.
const SEEN = browser.runtime.getManifest().permissions.filter((permission) => permission.startsWith("https://"));

let engine;
let settings;
let font;
let css = "";
let probe = "";
let adRules;
/** Scriptlets as code: `MAIN` runs as part of the page, `ISOLATED` beside it. */
let adCode = { MAIN: "", ISOLATED: "" };
let registrations = [];
let filtersFailed = false;
let reportsStopped = 0;
let started = false;

/* ---------- Style ---------- */

// One change at a time, or two quick ones could leave both styles in place.
let queue = Promise.resolve();
const apply = () => (queue = queue.then(applyNow, applyNow));

async function applyNow() {
  const { on, blockAds, stopReports, smallThumbnails } = settings;
  listen(stopReport, on && stopReports, REPORTS);
  listen(shrinkThumbnail, on && smallThumbnails, PICTURES);
  listen(filterRequest, on && blockAds, SEEN);

  const nextCss = engine.stylesheet(settings).replaceAll("RT_FONT", font);
  const nextAdCode = await scriptletCode(on && blockAds ? adRules.scriptlets : []);
  const newStyle = nextCss !== css;
  if (!newStyle && nextAdCode.MAIN === adCode.MAIN && nextAdCode.ISOLATED === adCode.ISOLATED) return;
  css = nextCss;
  adCode = nextAdCode;

  // Pages opened from now on get both before they draw or run anything. The
  // style travels inside a script, because Firefox cannot take back a stylesheet
  // that was registered as one, and settings should change open pages too.
  const old = registrations;
  const scripts = [
    ...(css ? [{ js: pageScripts() }] : []),
    ...Object.entries(adCode)
      .filter(([, code]) => code)
      .map(([world, code]) => ({ js: [{ code }], world, allFrames: true, matchAboutBlank: true })),
  ];
  registrations = await Promise.all(
    scripts.map((script) => browser.contentScripts.register({ matches: [SITE], runAt: "document_start", ...script })),
  );
  await Promise.all(old.map((registration) => registration.unregister()));

  if (!newStyle) return;
  const tabs = await browser.tabs.query({ url: SITE, discarded: false });
  await Promise.allSettled(tabs.map(({ id }) => restyle(id)));
}

/** What content.js gets to know. */
const pageState = () => ({ css, probe, hideByText: settings.on && settings.blockAds ? adRules.hideByText : [] });
const pageScripts = () => [{ code: `var rustTube = ${JSON.stringify(pageState())};` }, { file: "content.js" }];

/** Gives an open page the current style. */
async function restyle(tab) {
  try {
    await browser.tabs.sendMessage(tab, pageState());
  } catch {
    // Nobody there: the page is older than PinchyPlay, or was opened while it was off.
    if (!css) return;
    for (const script of pageScripts()) await browser.tabs.executeScript(tab, { ...script, runAt: "document_start" });
  }
}

function listen(listener, wanted, urls) {
  const event = browser.webRequest.onBeforeRequest;
  if (wanted === event.hasListener(listener)) return;
  if (wanted) event.addListener(listener, { urls }, ["blocking"]);
  else event.removeListener(listener);
}

/* ---------- Requests ---------- */

function stopReport({ url, type }) {
  if (!engine.isReport(url)) return {};
  reportsStopped += 1;
  // An empty answer counts as delivered, so YouTube does not keep it for later.
  return type === "xmlhttprequest" ? { redirectUrl: "data:application/json,{}" } : { cancel: true };
}

function filterRequest({ url, type, method, documentUrl }) {
  // uBlock's lists block usage reports as well, but those have their own switch.
  if (engine.isReport(url)) return {};
  return engine.check(url, documentUrl ?? url, type, method.toLowerCase()) ?? {};
}

function shrinkThumbnail({ url }) {
  const small = engine.smallThumbnail(url);
  return small ? { redirectUrl: small } : {};
}

/* ---------- Color from the video ---------- */

let lastVideo;

/** The video an address of YouTube is about, if it is about one. */
function videoIn(address) {
  if (!address?.startsWith("https://www.youtube.com/")) return undefined;
  const { pathname, searchParams } = new URL(address);
  const id = searchParams.get("v") ?? /^\/(?:shorts|live)\/([^/]+)/.exec(pathname)?.[1];
  return /^[\w-]{11}$/.test(id ?? "") ? id : undefined;
}

const wantsVideoColor = () => settings?.on && settings.color === "video";

/** Follows the tab someone looks at. A video opened in the background waits. */
async function followTab({ url, active, incognito }) {
  // The color is saved, and nothing from a private window may be.
  if (wantsVideoColor() && active && !incognito) await takeColorFrom(videoIn(url));
}

async function takeColorFrom(id) {
  if (!id || id === lastVideo) return;
  lastVideo = id;
  try {
    const picture = await fetch(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`);
    // A missing thumbnail comes with a grey picture of its own.
    if (!picture.ok) throw new Error(`answered ${picture.status}`);
    const bitmap = await createImageBitmap(await picture.blob(), { resizeWidth: 96, resizeHeight: 54 });
    const canvas = new OffscreenCanvas(96, 54).getContext("2d");
    canvas.drawImage(bitmap, 0, 0);
    const color = engine.seed(canvas.getImageData(0, 0, 96, 54).data);
    // Someone may have clicked on, or picked another color, in the meantime.
    if (id === lastVideo && wantsVideoColor()) await change({ video: color });
  } catch (error) {
    if (id === lastVideo) lastVideo = undefined;
    console.warn("PinchyPlay could not read the thumbnail, the color stays.", error);
  }
}

browser.tabs.onUpdated.addListener((_id, _changes, tab) => followTab(tab), { urls: [SITE], properties: ["url"] });
browser.tabs.onActivated.addListener(async ({ tabId }) => {
  // Most tabs are not YouTube's, and most people have another color.
  if (wantsVideoColor()) await followTab(await browser.tabs.get(tabId));
});

/* ---------- Filters ---------- */

let updating;

/** Looks for new filters. Two calls at once share one look. */
const updateFilters = (options) =>
  (updating ??= (async () => {
    const { changed, failed } = await updateLists(engine, options);
    filtersFailed = failed;
    if (!changed) return;
    adRules = engine.block(allRules());
    await apply();
  })().finally(() => (updating = undefined)));

browser.alarms.onAlarm.addListener(async () => {
  await ready;
  if (started && settings.on && settings.blockAds) await updateFilters();
});
browser.alarms.create("filters", { delayInMinutes: 1, periodInMinutes: 60 });

/* ---------- Settings ---------- */

async function change(changes) {
  settings = engine.settings({ ...settings, ...changes });
  await browser.storage.local.set({ settings });
  await apply();
}

/** For the moment this color is chosen: the video that was looked at last. */
async function followOpenVideo() {
  lastVideo = undefined;
  const tabs = await browser.tabs.query({ url: SITE });
  const videos = tabs.filter(({ url, incognito }) => videoIn(url) && !incognito);
  await takeColorFrom(videoIn(videos.sort((a, b) => b.lastAccessed - a.lastAccessed)[0]?.url));
}

browser.runtime.onMessage.addListener(async (message) => {
  await ready;
  if (!started) return undefined;
  if (message?.variables) return learnVariables(message.variables);
  if (message?.change) {
    await change(message.change);
    if (message.change.color === "video") await followOpenVideo();
  }
  if (message === "update") await updateFilters({ now: true });
  return { settings, reportsStopped, filters: filterState(), ...engine.popup(settings) };
});

/** An update of YouTube gave its color variables new names. */
async function learnVariables(all) {
  const variables = engine.learn(all);
  if (!variables.length) return;
  probe = variables[0][0];
  await browser.storage.local.set({ variables });
  await apply();
}

const filterState = () => ({
  checked: Math.min(...Object.values(lists).map(({ checked }) => checked)),
  failed: filtersFailed,
});

/* ---------- Start ---------- */

async function loadFont() {
  const file = await fetch(browser.runtime.getURL("fonts/google-sans-flex.woff2"));
  return `data:font/woff2;base64,${new Uint8Array(await file.arrayBuffer()).toBase64()}`;
}

async function start() {
  let saved;
  [engine, font, saved] = await Promise.all([
    loadEngine(),
    loadFont(),
    browser.storage.local.get(["settings", "variables"]),
    loadLists(),
  ]);
  const shipped = await fetch(browser.runtime.getURL("variables.json"));
  probe = engine.learn(saved.variables ?? (await shipped.json()))[0]?.[0] ?? "";
  settings = engine.settings(saved.settings ?? {});
  adRules = engine.block(allRules());
  await apply();
  started = true;
}

// If anything goes wrong here, YouTube simply stays the way it is.
const ready = start().catch((error) => console.error("PinchyPlay could not start.", error));

// Firefox can open YouTube before the engine is ready, right after it starts.
// That one page waits a moment, instead of showing the old look first.
const patience = new Promise((done) => setTimeout(done, 1500));
browser.webRequest.onBeforeRequest.addListener(
  () => (started ? {} : Promise.race([ready, patience]).then(() => ({}))),
  { urls: [SITE], types: ["main_frame"] },
  ["blocking"],
);
