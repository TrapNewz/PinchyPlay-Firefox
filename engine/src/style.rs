//! Puts the stylesheet together: tokens first, then only the parts the user
//! switched on, so YouTube never has to match rules that do nothing.

use crate::{
    motion,
    settings::{Motion, Settings},
    theme::{self, CHOICES},
    variables::{self, Variable},
};
use serde_json::json;
use std::fmt::Write;

const FONT: &str = include_str!("style/font.css");
const COLORS: &str = include_str!("style/colors.css");
const SHAPES: &str = include_str!("style/shapes.css");
const MOTION: [&str; 3] = [
    include_str!("style/motion.css"),
    include_str!("style/motion-player.css"),
    include_str!("style/motion-details.css"),
];
const PROMOS: &str = include_str!("style/promos.css");
const SHORTS: &str = include_str!("style/shorts.css");
const OFFSCREEN: &str = include_str!("style/offscreen.css");
const GLOW: &str = include_str!("style/glow.css");

/// The stylesheet for YouTube. Empty when PinchyPlay is switched off. `ads` are
/// the selectors from the filter lists.
pub fn page(settings: &Settings, youtube: &[Variable], ads: &[String]) -> String {
    if !settings.on {
        return String::new();
    }
    let mut css = String::with_capacity(32 * 1024);
    // Parts of the page can be dark while the rest is light, like the video page.
    let _ = write!(
        css,
        "html,[light]{{{}}}[dark]{{{}}}html{{{}}}html,[dark],[light]{{{}}}",
        colors(settings, false),
        colors(settings, true),
        springs(settings.motion),
        variables::css(youtube),
    );
    for (wanted, part) in [
        (settings.font, FONT),
        (true, COLORS),
        (true, SHAPES),
        (settings.motion != Motion::Off, MOTION[0]),
        (settings.motion != Motion::Off, MOTION[1]),
        (settings.motion != Motion::Off, MOTION[2]),
        (settings.hide_promos, PROMOS),
        (settings.hide_shorts, SHORTS),
        (settings.skip_offscreen, OFFSCREEN),
        (settings.no_glow, GLOW),
    ] {
        if wanted {
            squeeze(part, &mut css);
        }
    }
    if settings.block_ads {
        // One rule each: a selector Firefox cannot read only takes itself out.
        for selector in ads.iter().map(String::as_str).chain(["[rt-ad]"]) {
            let _ = write!(css, "{selector}{{display:none!important}}");
        }
    }
    css
}

/// What the settings window needs to draw itself.
pub fn popup(settings: &Settings) -> String {
    let choices: Vec<_> = CHOICES
        .iter()
        .map(|(color, name)| {
            let swatch = |dark| {
                let palette = theme::palette(settings, *color, dark);
                ["primary", "secondary-container", "tertiary"].map(|n| {
                    palette
                        .iter()
                        .find(|(name, _)| *name == n)
                        .map(|(_, c)| format!("#{}", c.as_hex()))
                })
            };
            json!({ "id": color, "name": name, "light": swatch(false), "dark": swatch(true) })
        })
        .collect();
    json!({
        "choices": choices,
        "css": format!(
            ":root{{{}{}}}@media (prefers-color-scheme:dark){{:root{{{}}}}}",
            colors(settings, false), springs(settings.motion), colors(settings, true)
        ),
    })
    .to_string()
}

fn colors(settings: &Settings, dark: bool) -> String {
    let mut css = String::new();
    for (name, color) in theme::palette(settings, settings.color, dark) {
        let _ = write!(css, "--rt-{name}:#{};", color.as_hex());
    }
    // The player is dark in both modes, so it always gets the light tone.
    if !dark {
        let palette = theme::palette(settings, settings.color, true);
        for (name, color) in palette {
            let _ = match name {
                "primary" => write!(css, "--rt-player:#{};", color.as_hex()),
                "on-primary" => write!(css, "--rt-on-player:#{};", color.as_hex()),
                _ => Ok(()),
            };
        }
    }
    css
}

fn springs(motion: Motion) -> String {
    motion::tokens(motion)
        .into_iter()
        .fold(String::new(), |mut css, (name, value)| {
            let _ = write!(css, "--rt-{name}:{value};");
            css
        })
}

/// Drops comments, indentation and line breaks.
fn squeeze(css: &str, out: &mut String) {
    let mut rest = css;
    while let Some(start) = rest.find("/*") {
        squeeze_lines(&rest[..start], out);
        rest = rest[start..]
            .find("*/")
            .map_or("", |end| &rest[start + end + 2..]);
    }
    squeeze_lines(rest, out);
}

fn squeeze_lines(css: &str, out: &mut String) {
    for line in css.lines().map(str::trim).filter(|l| !l.is_empty()) {
        out.push_str(line);
        // A selector or value that goes on in the next line needs the gap.
        if !line.ends_with([',', '{', '}', ';']) {
            out.push(' ');
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn css(change: impl FnOnce(&mut Settings)) -> String {
        let mut settings = Settings::default();
        change(&mut settings);
        page(
            &settings,
            &[Variable(
                "--tmain".into(),
                "#f1f1f1".into(),
                "#0f0f0f".into(),
            )],
            &["ytd-ad-slot-renderer".to_owned()],
        )
    }

    #[test]
    fn ads_are_hidden_only_when_that_is_wanted() {
        let rule = "ytd-ad-slot-renderer{display:none!important}";
        assert!(css(|_| ()).contains(rule));
        assert!(!css(|s| s.block_ads = false).contains(rule));
    }

    #[test]
    fn switched_off_means_no_style_at_all() {
        assert_eq!(css(|s| s.on = false), "");
    }

    #[test]
    fn a_part_is_only_there_when_it_is_wanted() {
        assert!(css(|_| ()).contains("content-visibility"));
        assert!(!css(|s| s.skip_offscreen = false).contains("content-visibility"));
        assert!(!css(|s| s.motion = Motion::Off).contains("@keyframes"));
        assert!(!css(|_| ()).contains("is-shorts"));
        assert!(css(|s| s.hide_shorts = true).contains("is-shorts"));
        assert!(!css(|s| s.font = false).contains("@font-face"));
    }

    #[test]
    fn youtubes_variables_get_our_colors() {
        assert!(
            css(|_| ()).contains("html,[dark],[light]{--tmain:var(--rt-on-surface)!important;}")
        );
    }

    #[test]
    fn every_token_that_is_used_exists() {
        let css = css(|s| s.hide_shorts = true);
        for used in css.split("var(--rt-").skip(1) {
            let name = used.split([')', ',']).next().unwrap();
            assert!(
                css.contains(&format!("--rt-{name}:")),
                "--rt-{name} is used but never set"
            );
        }
    }

    #[test]
    fn brackets_are_balanced_and_comments_are_gone() {
        let css = css(|s| s.hide_shorts = true);
        assert_eq!(css.matches('{').count(), css.matches('}').count());
        assert!(!css.contains("/*") && !css.contains('\n'));
    }

    #[test]
    fn colours_are_written_the_way_css_reads_them() {
        let css = css(|s| s.color = crate::settings::Color::Mocha);
        assert!(css.contains("--rt-surface:#1e1e2e;"));
        assert!(css.contains("--rt-player:#cba6f7;"));
    }

    #[test]
    fn squeezing_keeps_gaps_that_mean_something() {
        let mut out = String::new();
        squeeze("a\n  b {\n  /* why */ color: red;\n}\n", &mut out);
        assert_eq!(out, "a b {color: red;}");
    }

    #[test]
    fn the_popup_gets_a_swatch_for_every_colour() {
        let data: serde_json::Value = serde_json::from_str(&popup(&Settings::default())).unwrap();
        assert_eq!(data["choices"].as_array().unwrap().len(), CHOICES.len());
        assert!(
            data["choices"][0]["light"][0]
                .as_str()
                .unwrap()
                .starts_with('#')
        );
    }
}
