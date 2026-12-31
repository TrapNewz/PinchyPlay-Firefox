<img src="extension/icon.svg" width="96" alt="A crab with a play button for a body">

# PinchyPlay for Firefox

Called RustTube until 0.1.2. There are also apps with the same name for [iPhone and Android](https://github.com/TrapNewz/RustTube-Mobile) and [Apple TV](https://github.com/TrapNewz/PinchyPlay-TV).

A Firefox extension that makes YouTube lighter to load, takes the ads out, and gives it a clean, animated look in Google's Material style. The engine is written in Rust and runs as WebAssembly.

Unofficial. Not connected to YouTube, Google or uBlock Origin.

## What it does

**Ads.** Uses the filters of [uBlock Origin](https://github.com/gorhill/uBlock) and checks for new ones as often as uBlock itself does, about every five hours. "Update" in the settings checks right away.

> If you also have uBlock Origin, turn one of the two off on YouTube. Two ad blockers on one page get in each other's way.

**Speed**

| Setting | What it saves |
| --- | --- |
| Skip what's off screen | Firefox does no layout or painting for videos and comments outside the window |
| Stop usage reports | YouTube's reports about how you use the page never leave your computer. Watch history keeps working |
| No glow around videos | The blurred copy of the video behind the player is not drawn, and neither are blurred bars and menus |
| Small thumbnails (off at first) | Pictures of 320 instead of 720 pixels. Helps on slow internet |

It also connects to YouTube's picture servers early, and Google's font comes with the extension instead of being downloaded.

**Look.** Eight colors: four from Google, Violet, Catppuccin Mocha, one that follows the thumbnail of the video, and one you pick. Light and dark follow YouTube. YouTube's own promotions are hidden, and Shorts if you like.

**Animation.** Lists arrive one after the other, the player's controls glide, the like button jumps, the bell rings, channel pictures change shape, menus grow out of their corner. All of it follows Material's springs. There is a calmer set, or none, and it stays off if your computer is set to reduce motion.

## How much faster?

Time Firefox 162 needs to lay the page out:

| | YouTube alone | With PinchyPlay |
| --- | --- | --- |
| Resizing a long page of search results (227 entries) | 53 ms | 9 ms |
| Opening a page with 300 videos | 26 ms | 20 ms |
| Resizing that page | 7 ms | 3 ms |

The first row is a saved copy of YouTube's real page, made longer. The others are the pretend YouTube of the tests (`node tests/firefox/speed.mjs`, middle of 42 runs). With 60 videos there is no difference: this helps on pages you have scrolled for a while. How many seconds the live site takes to open was not measured.

## Install

To try it: open `about:debugging#/runtime/this-firefox`, choose "Load Temporary Add-on" and pick the `.xpi`. It stays until Firefox closes. Needs Firefox 140 or newer, or a browser based on it, like Zen.

### Publish it on Mozilla's site

It is free.

1. Sign in at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/) and choose "Submit a New Add-on". "On this site" lists it for everyone. "On your own" only signs it, so that it can be installed for good.
2. Upload `pinchyplay-<version>.xpi`.
3. When asked whether you use tools that generate code, answer yes and upload `pinchyplay-<version>-source.zip`. The engine is compiled, so reviewers need it.
4. For the next version, raise `version` in `extension/manifest.json` first. Mozilla takes each number once.

## Build

Needs [Rust](https://rustup.rs) (the version in `rust-toolchain.toml` is fetched by itself), Node 22 and `zip`. Made on Ubuntu 24.04.

```bash
node tools/build.mjs
```

The files are in `dist/`. The same source gives the same `.xpi`, byte for byte.

To bring in the newest uBlock Origin before a release:

```bash
node tools/update-ublock.mjs
```

## How it works

| Part | Job |
| --- | --- |
| `engine/` | Rust: colors, springs, the stylesheet, reading filter lists, judging requests. Knows nothing about browsers |
| `extension/background.js` | Connects the engine to Firefox |
| `extension/ads.js` | Keeps the filter lists fresh, turns scriptlets into code for the page |
| `extension/content.js` | The only file that runs inside YouTube besides uBlock's scriptlets, so it is small |
| `extension/ublock/` | uBlock Origin's scriptlets, unchanged |

[docs/DESIGN.md](docs/DESIGN.md) explains why it is built this way.

## Testing

```bash
cargo test
```

The browser tests start a real Firefox on a pretend YouTube. They need a build first, and [geckodriver](https://github.com/mozilla/geckodriver/releases) and OpenSSL.

```bash
FIREFOX=/path/to/firefox node --test tests/firefox/rusttube.test.mjs
```

## License

[GPL-3.0-or-later](LICENSE), because it includes parts of uBlock Origin.

- Scriptlets and filters: [uBlock Origin](https://github.com/gorhill/uBlock) and [uAssets](https://github.com/uBlockOrigin/uAssets), GPL-3.0
- EasyList and EasyPrivacy: [The EasyList authors](https://easylist.to), GPL-3.0 or CC BY-SA 3.0
- Request matching: [adblock-rust](https://github.com/brave/adblock-rust) by Brave, MPL-2.0
- Color maths: [material-colors](https://github.com/Aiving/material-colors), MIT or Apache-2.0
- Font: [Google Sans Flex](https://github.com/googlefonts/googlesans-flex), OFL-1.1
- Mocha: [Catppuccin](https://catppuccin.com), MIT
