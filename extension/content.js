"use strict";
// Runs inside YouTube, so it stays small: everything here costs loading time.
// background.js puts the stylesheet in rustTubeStyle right before this runs.
(() => {
  const root = document.documentElement;
  const page = window.wrappedJSObject;

  /* An adopted stylesheet comes after all of YouTube's own, cannot be blocked by
     its rules, and can be swapped while the page is open. */
  const sheet = new page.CSSStyleSheet();
  sheet.rustTube = true;
  sheet.replaceSync(rustTubeStyle);
  const attach = () => {
    const sheets = page.document.adoptedStyleSheets;
    if (sheets.includes(sheet)) return;
    // An update of RustTube leaves the older sheet behind.
    for (let i = sheets.length - 1; i >= 0; i--) if (sheets[i].rustTube) sheets.splice(i, 1);
    sheets.push(sheet);
  };
  attach();
  browser.runtime.onMessage.addListener(({ css }) => {
    sheet.replaceSync(css);
    return Promise.resolve();
  });

  // Shake hands with the picture servers now, not when the first picture is due.
  for (const href of ["https://i.ytimg.com", "https://yt3.ggpht.com"]) {
    const link = Object.assign(document.createElement("link"), { rel: "preconnect", href });
    root.append(link);
    link.remove();
  }

  // The line at the top while YouTube fetches the next page.
  document.querySelector("#rt-wait")?.remove();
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
    attach();
    if (!moving) return;
    stop();
    root.setAttribute("rt-arrived", "");
    clearTimeout(timer);
    timer = setTimeout(() => root.removeAttribute("rt-arrived"), 400);
  });
})();
