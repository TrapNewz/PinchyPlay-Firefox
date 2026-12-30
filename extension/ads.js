"use strict";
// Ad blocking with uBlock Origin's filters. The engine reads the lists; this
// file keeps them up to date and turns scriptlets into code for the page.

const LISTS = {
  "ublock-filters": { path: "filters/filters.min.txt", trusted: true },
  "ublock-quick-fixes": { path: "filters/quick-fixes.min.txt", trusted: true },
  "ublock-privacy": { path: "filters/privacy.min.txt", trusted: true },
  "ublock-unbreak": { path: "filters/unbreak.min.txt", trusted: true },
  "ublock-badware": { path: "filters/badware.min.txt", trusted: true },
  easylist: { path: "thirdparties/easylist.txt", trusted: false },
  easyprivacy: { path: "thirdparties/easyprivacy.txt", trusted: false },
};
// The servers uBlock Origin itself uses. The next one is asked if one fails.
const SERVERS = [
  "https://ublockorigin.github.io/uAssetsCDN/",
  "https://ublockorigin.pages.dev/",
  "https://cdn.jsdelivr.net/gh/uBlockOrigin/uAssetsCDN@main/",
];
const HOUR = 3_600_000;

/** For each list: its picked rules, when it was last checked, and how long it stays fresh. */
let lists = {};

/** The saved lists, or the ones that came with the extension if those are newer. */
async function loadLists() {
  const [shipped, saved] = await Promise.all([
    fetch(browser.runtime.getURL("filters.json")).then((file) => file.json()),
    browser.storage.local.get("lists"),
  ]);
  for (const id of Object.keys(LISTS)) {
    const mine = saved.lists?.[id];
    lists[id] = mine?.checked > shipped[id].checked ? mine : shipped[id];
  }
}

const allRules = () => Object.values(lists).map(({ rules }) => rules).join("\n");

/** Fetches every list that is due. Says whether any rule changed. */
async function updateLists(engine, { now = false } = {}) {
  const due = Object.keys(LISTS).filter((id) => now || Date.now() - lists[id].checked >= lists[id].fresh);
  const results = await Promise.allSettled(due.map((id) => updateList(engine, id)));
  if (due.length) await browser.storage.local.set({ lists });
  const failed = results.filter(({ status }) => status === "rejected");
  for (const { reason } of failed) console.warn("PinchyPlay keeps the filters it has:", reason);
  return { changed: results.some(({ value }) => value), failed: failed.length > 0 };
}

async function updateList(engine, id) {
  const text = await download(LISTS[id].path);
  const rules = engine.pick(text, LISTS[id].trusted);
  const changed = rules !== lists[id].rules;
  lists[id] = { rules, checked: Date.now(), fresh: freshFor(text) };
  return changed;
}

async function download(path) {
  let problem;
  for (const server of SERVERS) {
    try {
      // "no-cache" asks whether the copy at hand is still the newest. If it is,
      // the list is not sent again.
      const reply = await fetch(server + path, { cache: "no-cache", signal: AbortSignal.timeout(30_000) });
      if (!reply.ok) throw new Error(`${server + path} answered ${reply.status}`);
      const text = await reply.text();
      // An error page must not replace the rules.
      if (!/^(!|\[Adblock)/.test(text)) throw new Error(`${server + path} is not a filter list`);
      return text;
    } catch (error) {
      problem = error;
    }
  }
  throw problem;
}

/** Each list says how often to look for news. uBlock Origin keeps to the same lines. */
function freshFor(text) {
  const head = text.slice(0, 2000);
  const [, count, unit] =
    /^! Diff-Expires: *(\d+) *(minute|hour|day)/m.exec(head) ?? /^! Expires: *(\d+) *(minute|hour|day)/m.exec(head) ?? [];
  const length = { minute: HOUR / 60, hour: HOUR, day: 24 * HOUR }[unit] ?? 0;
  return Math.max(HOUR, count * length || 24 * HOUR);
}

/** Code that runs these scriptlets, for each of the two worlds they can belong to. */
async function scriptletCode(calls) {
  const [{ builtinScriptlets }, { ArglistParser }] = await Promise.all([
    import("./ublock/resources/scriptlets.js"),
    import("./ublock/arglist-parser.js"),
  ]);
  const known = new Map();
  for (const scriptlet of builtinScriptlets) {
    for (const name of [scriptlet.name, ...(scriptlet.aliases ?? [])]) known.set(name, scriptlet);
  }

  const parser = new ArglistParser(",");
  const split = (call) => {
    const parts = [];
    for (let at = 0; at < call.length; at = parser.separatorEnd) {
      parser.nextArg(call, at);
      const part = call.slice(parser.argBeg, parser.argEnd);
      parts.push(parser.transform ? parser.normalizeArg(part) : part);
      if (parser.separatorEnd === parser.separatorBeg) break;
    }
    return parts;
  };

  const worlds = { MAIN: { functions: new Map(), runs: [] }, ISOLATED: { functions: new Map(), runs: [] } };
  const need = (scriptlet, functions) => {
    if (!scriptlet || functions.has(scriptlet.name)) return;
    functions.set(scriptlet.name, scriptlet.fn.toString());
    for (const name of scriptlet.dependencies ?? []) need(known.get(name), functions);
  };
  for (const call of calls) {
    const [token, ...values] = split(call);
    const scriptlet = known.get(`${token}.js`);
    // Newer than the scriptlets that came with this version of PinchyPlay.
    if (!scriptlet) continue;
    const { functions, runs } = worlds[scriptlet.world ?? "MAIN"];
    need(scriptlet, functions);
    runs.push(`try { ${scriptlet.fn.name}(${values.map((value) => JSON.stringify(value)).join(", ")}); } catch {}`);
  }
  const code = ({ functions, runs }) =>
    runs.length
      ? `(() => {\nconst scriptletGlobals = {};\n${[...functions.values()].join("\n")}\n${runs.join("\n")}\n})();`
      : "";
  return { MAIN: code(worlds.MAIN), ISOLATED: code(worlds.ISOLATED) };
}
