// Builds the extension: node tools/build.mjs
// Leaves dist/rusttube-<version>.xpi and, for Mozilla's reviewers, the source.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const extension = join(root, "extension");
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, stdio: "inherit", ...options });

// Folder names of this computer would end up in the engine, and then nobody
// else could build the same file.
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
run("cargo", ["build", "--release", "--locked", "--target", "wasm32-unknown-unknown"], {
  env: { ...process.env, RUSTFLAGS: `--remap-path-prefix=${cargoHome}=/cargo --remap-path-prefix=${root}=/rusttube` },
});
cpSync(join(root, "target/wasm32-unknown-unknown/release/rusttube_engine.wasm"), join(extension, "engine.wasm"));

const { version } = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8"));
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);

// Same date and order every time, so the same source gives the same file.
const files = readdirSync(extension, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(extension.length + 1))
  .sort();
for (const file of files) utimesSync(join(extension, file), 946684800, 946684800);
const xpi = join(dist, `rusttube-${version}.xpi`);
run("zip", ["-q", "-X", "-9", xpi, ...files], { cwd: extension, env: { ...process.env, TZ: "UTC" } });

// Inside the unpacked source there is no git, and no need to pack it again.
if (existsSync(join(root, ".git"))) {
  const source = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root }).toString().trim().split("\n");
  run("zip", ["-q", "-X", "-9", join(dist, `rusttube-${version}-source.zip`), ...source]);
}
console.log(`Built RustTube ${version}`);
