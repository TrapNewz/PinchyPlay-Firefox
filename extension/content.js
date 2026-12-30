"use strict";
// Runs inside YouTube, so it stays small: everything here costs loading time.
// background.js puts the stylesheet and more in rustTube right before this runs.
(() => {
  const root = document.documentElement;
  const page = window.wrappedJSObject;

  /* An adopted stylesheet comes after all of YouTube's own, cannot be blocked by
     its rules, and can be swapped while the page is open. */
  const sheet = new page.CSSStyleSheet();
  sheet.rustTube = true;
  sheet.replaceSync(rustTube.css);
  const attach = () => {
    const sheets = page.document.adoptedStyleSheets;
    if (sheets.includes(sheet)) return;
    // An update of PinchyPlay leaves the older sheet behind.
    for (let i = sheets.length - 1; i >= 0; i--) if (sheets[i].rustTube) sheets.splice(i, 1);
    sheets.push(sheet);
  };
  attach();
  browser.runtime.onMessage.addListener(({ css, hideByText }) => {
    sheet.replaceSync(css);
    watchText(hideByText);
    return Promise.resolve();
  });

  // A few filters hide things by what they say, which CSS cannot do.
  let watcher;
  function watchText(rules) {
    watcher?.disconnect();
    for (const element of document.querySelectorAll("[rt-ad]")) element.removeAttribute("rt-ad");
    if (!rules.length) return;
    const tests = rules.flatMap(([selector, text]) => {
      try {
        document.querySelector(selector);
        const [, pattern, flags] = /^\/(.+)\/(\w*)$/.exec(text) ?? [];
        const wanted = pattern && new RegExp(pattern, flags);
        return [[selector, (words) => (wanted ? words.search(wanted) >= 0 : words.includes(text))]];
      } catch {
        // Lists change by themselves. A rule Firefox cannot read is left out.
        return [];
      }
    });
    let waiting = false;
    const look = () => {
      waiting = false;
      for (const [selector, matches] of tests) {
        for (const element of document.querySelectorAll(selector)) {
          element.toggleAttribute("rt-ad", matches(element.textContent));
        }
      }
    };
    watcher = new MutationObserver(() => {
      if (waiting) return;
      waiting = true;
      setTimeout(look, 250);
    });
    watcher.observe(root, { childList: true, subtree: true });
    look();
  }
  watchText(rustTube.hideByText);

  // YouTube's color variables have scrambled names. If the ones PinchyPlay knows
  // are gone, YouTube was updated: read the new ones from its stylesheets.
  const checkNames = () => {
    if (getComputedStyle(root).getPropertyValue(rustTube.probe)) return;
    const modes = { dark: new Map(), light: new Map() };
    for (const { cssRules } of [...document.styleSheets].filter(({ href }) => href?.startsWith(location.origin))) {
      for (const { selectorText, style } of cssRules) {
        const mode = /^\[(dark|light)\]$/.exec(selectorText)?.[1];
        if (!mode) continue;
        for (const name of style) if (name.startsWith("--")) modes[mode].set(name, style.getPropertyValue(name).trim());
      }
    }
    const variables = [...modes.dark].filter(([name]) => modes.light.has(name)).map(([name, dark]) => [name, dark, modes.light.get(name)]);
    if (variables.length) browser.runtime.sendMessage({ variables });
  };
  const whenIdle = () => requestIdleCallback(checkNames, { timeout: 3000 });
  if (document.readyState === "complete") whenIdle();
  else window.addEventListener("load", whenIdle, { once: true });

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
  let pages = 0;
  let timer;
  const stop = () => wait.removeAttribute("on");
  document.addEventListener("yt-navigate-start", () => {
    if (!wait.isConnected) document.body?.append(wait);
    root.removeAttribute("rt-arrived");
    wait.setAttribute("on", "");
    clearTimeout(timer);
    timer = setTimeout(stop, 10_000);
  });
  document.addEventListener("yt-navigate-finish", () => {
    attach();
    stop();
    // The first page is already there. Fading it in would make it blink.
    if (++pages === 1) return;
    root.setAttribute("rt-arrived", "");
    clearTimeout(timer);
    timer = setTimeout(() => root.removeAttribute("rt-arrived"), 400);
  });
})();
