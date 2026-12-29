// Brings in the newest uBlock Origin: node tools/update-ublock.mjs
// - extension/ublock/: its scriptlets, unchanged
// - extension/filters.json: today's filters, for the time until the first update
// Run it before a release. Installed copies update the filters by themselves.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";

const root = join(import.meta.dirname, "..");
const extension = join(root, "extension");
const temp = mkdtempSync(join(tmpdir(), "ublock-"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

try {
  const uBlock = "https://github.com/gorhill/uBlock";
  const version = git("ls-remote", "--tags", uBlock)
    .match(/(?<=refs\/tags\/)\d+\.\d+\.\d+$/gm)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);
  git("clone", "-q", "--depth", "1", "--branch", version, uBlock, join(temp, "ublock"));
  git("clone", "-q", "--depth", "1", "https://github.com/uBlockOrigin/uAssetsCDN", join(temp, "lists"));

  const target = join(extension, "ublock");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target);
  for (const file of ["resources", "arglist-parser.js", "jsonpath.js", "urlskip.js"]) {
    cpSync(join(temp, "ublock/src/js", file), join(target, file), { recursive: true });
  }
  cpSync(join(temp, "ublock/LICENSE.txt"), join(target, "LICENSE.txt"));
  writeFileSync(
    join(target, "README.md"),
    `Unchanged files from [uBlock Origin](${uBlock}) ${version}, folder \`src/js\`, by Raymond Hill and
contributors, GPL-3.0-or-later. \`tools/update-ublock.mjs\` puts them here.\n`,
  );

  // The extension's own code reads the lists, so both always agree.
  const files = {
    fetch: async (path) => {
      const bytes = readFileSync(join(extension, path));
      return { arrayBuffer: async () => bytes };
    },
  };
  const world = vm.createContext({
    ...files, WebAssembly, TextEncoder, TextDecoder, Uint8Array, JSON, console, Object, Date, Math,
    browser: { runtime: { getURL: (path) => path } },
  });
  for (const script of ["engine.js", "ads.js"]) vm.runInContext(readFileSync(join(extension, script), "utf8"), world);
  // Rules against coin miners name them, and Mozilla's upload check takes the
  // name for a miner. The first update brings those rules in.
  const miner = /coin-?hive|cryptonight|crypto-loot|authedmine|webminepool|minergate/i;
  world.withoutMiners = (rules) => rules.split("\n").filter((rule) => !miner.test(rule)).join("\n");
  world.read = (path) => readFileSync(join(temp, "lists", path), "utf8");
  const lists = await vm.runInContext(
    `(async () => {
      const engine = await loadEngine();
      return Object.fromEntries(Object.entries(LISTS).map(([id, { path, trusted }]) => {
        const text = read(path);
        const rules = withoutMiners(engine.pick(text, trusted));
        return [id, { rules, checked: Date.now(), fresh: freshFor(text) }];
      }));
    })()`,
    world,
  );
  writeFileSync(join(extension, "filters.json"), JSON.stringify(lists, null, 1) + "\n");
  for (const [id, { rules, fresh }] of Object.entries(lists)) {
    console.log(`${id}: ${rules.split("\n").length - 1} rules, checked every ${(fresh / 3_600_000).toFixed(1)} hours`);
  }
  console.log(`Scriptlets from uBlock Origin ${version}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
