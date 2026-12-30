# Why PinchyPlay is built this way

## The rule behind everything
YouTube must never wait for PinchyPlay. The engine works in the background page, before YouTube is opened. A page only gets the finished result: one stylesheet, one small script, and the scriptlets.

## Decisions

**The stylesheet travels inside a script.** `contentScripts.register` can put a stylesheet in place before the first paint, but Firefox cannot take it back afterwards, so a setting would need a reload. `content.js` adds it as an adopted stylesheet instead: as early, last in line, and replaceable. In Firefox 140 a content script must create it through `wrappedJSObject`.

**Colors go by their values, not their names.** YouTube draws itself from some 165 variables with scrambled names (`--tffc2fd3a644f6275`), which may change with any update of YouTube. But each has one color for dark and one for light, and that pair gives away what it is for: `#f1f1f1` and `#0f0f0f` is always the main text. `variables.rs` holds the pairs, `extension/variables.json` the names of 2026-12-29. If those are gone, `content.js` reads the new ones from the page once, and they are saved.

**Names of elements are the weak spot.** `shapes.css` and the `motion` files name them. If YouTube renames one, that part looks like YouTube again, nothing worse. They were checked against YouTube's stylesheet of 2026-12-29.

**The color of a video is what catches the eye.** Android's way counts pixels, so a large, nearly grey background won over the bright thing in front of it. `seed_from_pixels` counts each color by how lively it is. Test changes with pixels taken from Firefox: it shrinks pictures more roughly than other programs, and that alone decided between orange and grey.

**The font answers to YouTube's names.** An `@font-face` called Roboto replaces YouTube's without a rule for every element. It is inside the stylesheet as data, because a file that websites can load would let them recognize each installation.

**Only the first screen is animated.** Animating every card took longer than the speed settings save: 36 ms of layout instead of 26 on 300 videos. Now it is 20. Measure with `tests/firefox/speed.mjs` after changing `motion.css` or `offscreen.css`.

**Small movements use `scale`, `rotate` and `translate`,** not `transform`. YouTube uses `transform` itself, and one would replace the other. Even `scale` moves an element that YouTube shifted by a percentage: grow the frame around it instead.

**A rule here can switch off something of YouTube's.** `background` removes pictures YouTube draws that way, like the check mark in the player's right-click menu. `transition` replaces YouTube's own, and whatever it leaves out jumps. Before adding either, look up the same element in YouTube's stylesheet.

**Usage reports get an empty answer, not an error.** YouTube keeps failed reports and sends them again. View counts and watch history (`/api/stats/`) are not touched by this setting. uBlock's lists block the reports as well, but the switch decides.

**uBlock's scriptlets, not only its addresses.** YouTube's ads come from the same addresses as its videos. uBlock takes them out with scriptlets that remove ads from the page's data. They are included unchanged in `extension/ublock/`.

**`cap_html_filtering` is off.** uBlock can also rewrite replies while they come in, which holds the page back. Its lists have a part for browsers without that, and PinchyPlay uses it.

**Lists are thinned out.** Of 181,000 rules, 7,800 can match on YouTube. `filters.rs` keeps those, so the blocker is ready in milliseconds. Left out:
- rules for addresses YouTube does not talk to, or for other websites
- hiding rules without a website (`##.ad`), thousands of them, written for other sites
- `:upward()`, `:style()` and other operators CSS does not have, except `:has-text()` at the end

**Only uBlock's own lists may run scriptlets.** EasyList and EasyPrivacy cannot put code into the page.

## For Mozilla's review
Lists are data, but some of uBlock's rules for YouTube carry a piece of script as an argument (`rpnt`). uBlock Origin works the same way. If a reviewer objects to updates of those, ship the lists with each version and take the alarm out of `background.js`.
