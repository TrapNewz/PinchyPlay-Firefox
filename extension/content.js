"use strict";
// Runs inside YouTube, so it stays small: everything here costs loading time.
(() => {
  const root = document.documentElement;

  // Shake hands with the picture servers now, not when the first picture is due.
  for (const href of ["https://i.ytimg.com", "https://yt3.ggpht.com"]) {
    const link = Object.assign(document.createElement("link"), { rel: "preconnect", href });
    root.append(link);
    link.remove();
  }

  // The style normally gets here first. A page that was open before RustTube
  // was has to ask for it.
  const checkStyle = () => {
    if (!getComputedStyle(root).getPropertyValue("--rt-on")) browser.runtime.sendMessage("unstyled");
  };

  // The line at the top while YouTube fetches the next page.
  const wait = document.createElement("div");
  wait.id = "rt-wait";
  wait.setAttribute("aria-hidden", "true");
  let moving = false;
  let timer;
  const stop = () => {
    moving = false;
    wait.removeAttribute("on");
  };
  document.addEventListener("yt-navigate-start", () => {
    if (!wait.isConnected) document.body?.append(wait);
    moving = true;
    wait.setAttribute("on", "");
    clearTimeout(timer);
    timer = setTimeout(stop, 10_000);
  });
  document.addEventListener("yt-navigate-finish", () => {
    if (!moving) return;
    clearTimeout(timer);
    stop();
    root.setAttribute("rt-arrived", "");
    timer = setTimeout(() => root.removeAttribute("rt-arrived"), 400);
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkStyle, { once: true });
  } else {
    checkStyle();
  }
})();
