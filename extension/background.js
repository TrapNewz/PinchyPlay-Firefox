"use strict";

const SITE = "https://www.youtube.com/*";
const REPORTS = [
  "https://www.youtube.com/youtubei/v1/log_event*",
  "https://www.youtube.com/error_204*",
  "https://www.youtube.com/csi_204*",
];

let engine;
let settings;
let css = "";
let registration;
let reportsStopped = 0;
let started = false;

/* ---------- Style ---------- */

// One change at a time, or two quick ones could leave both styles in place.
let queue = Promise.resolve();
const apply = () => (queue = queue.then(applyNow, applyNow));

async function applyNow() {
  listen(browser.webRequest.onBeforeRequest, stopReport, settings.on && settings.stopReports, REPORTS);
  listen(browser.webRequest.onBeforeRequest, shrinkThumbnail, settings.on && settings.smallThumbnails, [
    "https://i.ytimg.com/vi/*",
    "https://i.ytimg.com/vi_webp/*",
  ]);

  const before = css;
  const next = engine.stylesheet(settings).replaceAll("RT_BASE", browser.runtime.getURL(""));
  if (next === before) return;

  // Pages opened from now on get the style before they draw anything.
  const old = registration;
  registration = next
    ? await browser.contentScripts.register({ matches: [SITE], css: [{ code: next }], runAt: "document_start" })
    : undefined;
  css = next;
  await old?.unregister();

  // Pages that are already open: new style in first, then the old one out.
  if (!started) return;
  const tabs = await browser.tabs.query({ url: SITE });
  await Promise.allSettled(
    tabs.map(async ({ id }) => {
      if (next) await browser.tabs.insertCSS(id, { code: next, runAt: "document_start" });
      if (before) await browser.tabs.removeCSS(id, { code: before });
    }),
  );
}

function listen(event, listener, wanted, urls) {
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

function shrinkThumbnail({ url }) {
  const small = engine.smallThumbnail(url);
  return small ? { redirectUrl: small } : {};
}

/* ---------- Color from the video ---------- */

let lastVideo;

async function followVideo(_tab, { url }) {
  if (!settings?.on || settings.color !== "video") return;
  const id = new URL(url).searchParams.get("v");
  if (!/^[\w-]{11}$/.test(id ?? "") || id === lastVideo) return;
  lastVideo = id;
  try {
    const picture = await fetch(`https://i.ytimg.com/vi/${id}/mqdefault.jpg`);
    const bitmap = await createImageBitmap(await picture.blob(), { resizeWidth: 96, resizeHeight: 54 });
    const canvas = new OffscreenCanvas(96, 54).getContext("2d");
    canvas.drawImage(bitmap, 0, 0);
    const color = engine.seed(canvas.getImageData(0, 0, 96, 54).data);
    // Someone may have clicked on, or picked another color, in the meantime.
    if (id === lastVideo && settings.color === "video") await change({ video: color });
  } catch (error) {
    lastVideo = undefined;
    console.warn("RustTube could not read the thumbnail, the color stays.", error);
  }
}

browser.tabs.onUpdated.addListener(followVideo, { urls: [SITE], properties: ["url"] });

/* ---------- Settings ---------- */

async function change(changes) {
  settings = engine.settings({ ...settings, ...changes });
  await browser.storage.local.set({ settings });
  await apply();
}

async function followOpenVideo() {
  lastVideo = undefined;
  const tabs = await browser.tabs.query({ url: SITE });
  const newest = tabs.sort((a, b) => b.lastAccessed - a.lastAccessed)[0];
  if (newest) await followVideo(newest.id, newest);
}

browser.runtime.onMessage.addListener(async (message, sender) => {
  await ready;
  if (!engine) return undefined;
  if (message === "unstyled") {
    // A page that was open before RustTube was.
    if (css) await browser.tabs.insertCSS(sender.tab.id, { code: css, runAt: "document_start" });
    return undefined;
  }
  if (message?.change) {
    await change(message.change);
    if (message.change.color === "video") await followOpenVideo();
  }
  return { settings, reportsStopped, ...engine.popup(settings) };
});

/* ---------- Start ---------- */

async function start() {
  const [loaded, saved] = await Promise.all([loadEngine(), browser.storage.local.get("settings")]);
  engine = loaded;
  settings = engine.settings(saved.settings ?? {});
  await apply();
  started = true;
}

// If anything goes wrong here, YouTube simply stays the way it is.
const ready = start().catch((error) => console.error("RustTube could not start.", error));

// Firefox can open YouTube before the engine is ready, right after it starts.
// That one page waits a moment, instead of showing the old look first.
const patience = new Promise((done) => setTimeout(done, 1500));
browser.webRequest.onBeforeRequest.addListener(
  () => (started ? {} : Promise.race([ready, patience]).then(() => ({}))),
  { urls: [SITE], types: ["main_frame"] },
  ["blocking"],
);
