"use strict";

const ADS = [["blockAds", "Block ads", "In videos, between them and in lists"]];
const SPEED = [
  ["skipOffscreen", "Skip what's off screen", "Long pages stay quick"],
  ["stopReports", "Stop usage reports", "Watch history keeps working"],
  ["noGlow", "No glow around videos", "Less work for your computer"],
  ["smallThumbnails", "Small thumbnails", "Less to download, a little less sharp"],
];
const LOOK = [
  ["font", "Google's font"],
  ["hidePromos", "Hide YouTube's own promotions", "Premium offers, surveys, merch"],
  ["hideShorts", "Hide Shorts"],
];
const ICONS = {
  video: "M8 5.5v13l10.5-6.5z",
  custom: "M4 16.8V20h3.2l9.4-9.4-3.2-3.2zM19 8.2a1 1 0 0 0 0-1.4L17.2 5a1 1 0 0 0-1.4 0l-1.3 1.3 3.2 3.2z",
};

const $ = (selector) => document.querySelector(selector);
const dark = matchMedia("(prefers-color-scheme: dark)");
const theme = document.head.appendChild(document.createElement("style"));

function make(tag, props = {}, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

function icon(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.appendChild(document.createElementNS(svg.namespaceURI, "path")).setAttribute("d", path);
  return svg;
}

function toggle(key) {
  const input = make("input", { type: "checkbox" });
  input.setAttribute("role", "switch");
  input.dataset.setting = key;
  return input;
}

for (const [list, rows] of [["#ads", ADS], ["#speed", SPEED], ["#look", LOOK]]) {
  $(list).prepend(
    ...rows.map(([key, title, note]) => {
      const words = make("span", {}, title);
      if (note) words.append(make("small", {}, note));
      return make("label", { className: "row" }, words, toggle(key));
    }),
  );
}

/** Draws what the engine says. The first time it also makes the swatches. */
function show({ settings, choices, css, reportsStopped, filters }) {
  theme.textContent = css;
  document.body.toggleAttribute("off", !settings.on);
  document.body.toggleAttribute("still", settings.motion === "off");
  $("main").inert = !settings.on;

  if (!$(".swatches").childElementCount) {
    $(".swatches").append(
      ...choices.map(({ id, name }) => {
        const input = make("input", { type: "radio", name: "color", value: id });
        input.setAttribute("aria-label", name);
        const swatch = make("label", { className: "swatch", title: name }, input, make("span"));
        if (ICONS[id]) swatch.append(icon(ICONS[id]));
        return swatch;
      }),
    );
  }
  for (const { id, name, light, dark: night } of choices) {
    const input = $(`[name="color"][value="${id}"]`);
    const [a, b, c] = dark.matches ? night : light;
    input.nextSibling.style.cssText = `--a:${a};--b:${b};--c:${c}`;
    input.checked = id === settings.color;
    if (input.checked) $("#color-name").textContent = name;
  }
  $(".hue").hidden = settings.color !== "custom";
  if (document.activeElement !== $("#hue")) $("#hue").value = hueOf(settings.custom);

  $(`[name="motion"][value="${settings.motion}"]`).checked = true;
  for (const input of document.querySelectorAll("[data-setting]")) {
    input.checked = settings[input.dataset.setting];
  }
  $("#update").disabled = !settings.blockAds;
  $("#filters").textContent = filters.failed
    ? "Could not update, using the ones from before"
    : `Checked ${ago(filters.checked)}`;
  $("#count").hidden = !reportsStopped;
  $("#count").textContent =
    reportsStopped === 1
      ? "1 usage report stopped since Firefox started"
      : `${reportsStopped.toLocaleString()} usage reports stopped since Firefox started`;
  document.body.setAttribute("ready", "");
}

function ago(time) {
  const minutes = Math.round((time - Date.now()) / 60_000);
  if (minutes > -1) return "just now";
  const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (minutes > -60) return words.format(minutes, "minute");
  if (minutes > -1440) return words.format(Math.round(minutes / 60), "hour");
  return words.format(Math.round(minutes / 1440), "day");
}

const hex = (hue) => {
  const part = (n) => {
    const k = (n + hue / 30) % 12;
    const value = 0.5 - 0.35 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${part(0)}${part(8)}${part(4)}`;
};

function hueOf(color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const most = Math.max(r, g, b);
  const range = most - Math.min(r, g, b) || 1;
  const hue = most === r ? (g - b) / range : most === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  return Math.round(hue * 60 + 360) % 360;
}

let latest = 0;
async function change(changes) {
  const mine = ++latest;
  const state = await browser.runtime.sendMessage({ change: changes });
  // An older answer would flip back a switch that was pressed since.
  if (mine === latest) show(state);
}

$("#update").addEventListener("click", async ({ target }) => {
  target.disabled = true;
  target.textContent = "Checking";
  document.body.setAttribute("busy", "");
  const mine = ++latest;
  const state = await browser.runtime.sendMessage("update");
  target.textContent = "Update";
  target.disabled = false;
  document.body.removeAttribute("busy");
  // Something else was changed meanwhile: ask again how things stand now.
  if (mine === latest) show(state);
  else change({});
});

document.addEventListener("change", ({ target }) => {
  // Ads are taken out while a page loads, so an open page has to load again.
  if (target.dataset.setting === "blockAds") {
    target.closest(".row").querySelector("small").textContent = "Reload YouTube to see the change";
  }
  if (target.dataset.setting) change({ [target.dataset.setting]: target.checked });
  else if (target.name === "motion" || target.name === "color") change({ [target.name]: target.value });
  else if (target.id === "hue") change({ custom: hex(Number(target.value)) });
});
dark.addEventListener("change", () => change({}));

browser.runtime.sendMessage("popup").then((state) => {
  if (state) show(state);
  else document.body.replaceChildren("PinchyPlay could not start. Turn it off and on again in Firefox's add-ons.");
  document.body.setAttribute("ready", "");
});
