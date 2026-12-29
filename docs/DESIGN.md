# Why RustTube is built this way

## The rule behind everything
YouTube must never wait for RustTube. The engine works in the background page, before YouTube is opened. A page only gets the finished result: one stylesheet, one small script, and the scriptlets.

## Decisions

**The stylesheet travels inside a script.** `contentScripts.register` can put a stylesheet in place before the first paint, but Firefox cannot take it back afterwards, so a setting would need a reload. `content.js` adds it as an adopted stylesheet instead: as early, last in line, and replaceable. In Firefox 140 a content script must create it through `wrappedJSObject`.

**Variables before selectors.** YouTube draws itself from `--yt-spec-*` and `--yt-sys-color-baseline--*`. `colors.css` changes those, which also reaches parts of the page that are not known here. `shapes.css` names elements, so it is the part that a YouTube update can break. Then that part looks like YouTube again, nothing worse.

**The font answers to YouTube's names.** An `@font-face` called Roboto replaces YouTube's without a rule for every element. It is inside the stylesheet as data, because a file that websites can load would let them recognize each installation.

**Only the first screen is animated.** Animating every card took longer than the speed settings save: 36 ms of layout instead of 26 on 300 videos. Now it is 20. Measure with `tests/firefox/speed.mjs` after changing `motion.css` or `offscreen.css`.

**Small movements use `scale`, `rotate` and `translate`,** not `transform`. YouTube uses `transform` itself, and one would replace the other.

**Usage reports get an empty answer, not an error.** YouTube keeps failed reports and sends them again. View counts and watch history (`/api/stats/`) are not touched by this setting.

**uBlock's scriptlets, not only its addresses.** YouTube's ads come from the same addresses as its videos. uBlock takes them out with scriptlets that remove ads from the page's data. They are included unchanged in `extension/ublock/`.

**`cap_html_filtering` is off.** uBlock can also rewrite replies while they come in, which holds the page back. Its lists have a part for browsers without that, and RustTube uses it.

**Lists are thinned out.** Of 181,000 rules, 7,800 can match on YouTube. `filters.rs` keeps those, so the blocker is ready in milliseconds. Left out:
- rules for addresses YouTube does not talk to, or for other websites
- hiding rules without a website (`##.ad`), thousands of them, written for other sites
- `:upward()`, `:style()` and other operators CSS does not have, except `:has-text()` at the end

**Only uBlock's own lists may run scriptlets.** EasyList and EasyPrivacy cannot put code into the page.

## For Mozilla's review
Lists are data, but some of uBlock's rules for YouTube carry a piece of script as an argument (`rpnt`). uBlock Origin works the same way. If a reviewer objects to updates of those, ship the lists with each version and take the alarm out of `background.js`.
