//! What the user can choose. This is the only list of settings: JavaScript asks
//! the engine for the complete set and never keeps defaults of its own.

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Color {
    Blue,
    Red,
    Yellow,
    Green,
    Violet,
    Mocha,
    /// Follows the thumbnail of the video that is playing.
    Video,
    /// The colour in [`Settings::custom`].
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Motion {
    /// Material 3 Expressive: springs that overshoot a little.
    Expressive,
    /// Material's standard springs: quicker, no bounce.
    Calm,
    Off,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub on: bool,
    /// uBlock Origin's filters, see [`crate::filters`].
    pub block_ads: bool,
    pub color: Color,
    /// `#rrggbb`, used by [`Color::Custom`].
    pub custom: String,
    /// `#rrggbb`, taken from the current video. Used by [`Color::Video`].
    pub video: String,
    pub motion: Motion,
    pub font: bool,
    pub hide_promos: bool,
    pub hide_shorts: bool,
    /// Browser skips layout and paint of what is outside the window.
    pub skip_offscreen: bool,
    /// Usage reports are answered here and never leave the computer.
    pub stop_reports: bool,
    /// No moving glow around the video, no frosted glass.
    pub no_glow: bool,
    pub small_thumbnails: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            on: true,
            block_ads: true,
            color: Color::Blue,
            custom: "#00897b".into(),
            video: "#4285f4".into(),
            motion: Motion::Expressive,
            font: true,
            hide_promos: true,
            hide_shorts: false,
            skip_offscreen: true,
            stop_reports: true,
            no_glow: true,
            small_thumbnails: false,
        }
    }
}

impl Settings {
    /// Reads saved settings one by one. A value that is unknown or broken falls
    /// back to its default and does not take the others with it.
    pub fn read(saved: &[u8]) -> Self {
        let Ok(Value::Object(saved)) = serde_json::from_slice(saved) else {
            return Self::default();
        };
        let mut best = Self::default();
        for (key, value) in saved {
            let Ok(Value::Object(mut trial)) = serde_json::to_value(&best) else {
                continue;
            };
            if !trial.contains_key(&key) {
                continue;
            }
            trial.insert(key, value);
            if let Ok(next) = serde_json::from_value::<Self>(Value::Object(trial))
                && next.colors_are_valid()
            {
                best = next;
            }
        }
        best
    }

    /// These two end up in the stylesheet, so nothing but a colour may pass.
    fn colors_are_valid(&self) -> bool {
        [&self.custom, &self.video].into_iter().all(|c| {
            c.strip_prefix('#')
                .is_some_and(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        })
    }

    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_saved_gives_the_defaults() {
        assert_eq!(Settings::read(b""), Settings::default());
        assert_eq!(Settings::read(b"[1,2]"), Settings::default());
    }

    #[test]
    fn every_switch_is_in_the_settings_window() {
        let window = [
            include_str!("../../extension/popup.js"),
            include_str!("../../extension/popup.html"),
        ]
        .concat();
        let Ok(Value::Object(all)) = serde_json::to_value(Settings::default()) else {
            panic!("settings are not an object");
        };
        for (key, _) in all.iter().filter(|(_, value)| value.is_boolean()) {
            assert!(
                window.contains(&format!("\"{key}\"")),
                "{key} has no switch"
            );
        }
    }

    #[test]
    fn survives_a_round_trip() {
        let changed = Settings {
            color: Color::Mocha,
            motion: Motion::Calm,
            hide_shorts: true,
            ..Settings::default()
        };
        assert_eq!(Settings::read(changed.to_json().as_bytes()), changed);
    }

    #[test]
    fn one_broken_value_does_not_reset_the_others() {
        let read = Settings::read(br#"{"color":"plaid","hideShorts":true,"font":7,"gone":1}"#);
        assert_eq!(
            read,
            Settings {
                hide_shorts: true,
                ..Settings::default()
            }
        );
    }

    #[test]
    fn a_colour_cannot_smuggle_css() {
        let read = Settings::read(br##"{"custom":"#fff;}*{display:none","video":"#12345g"}"##);
        assert_eq!(read, Settings::default());
    }
}
