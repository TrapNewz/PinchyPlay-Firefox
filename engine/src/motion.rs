//! Springs. Material 3 describes movement as springs, CSS only knows easing
//! curves, so each spring is worked out here and written as a `linear()` curve.

use crate::settings::Motion;
use std::fmt::Write;

/// How far from its goal a spring may be and still count as arrived.
const CLOSE_ENOUGH: f64 = 0.004;
const POINTS: u32 = 28;

#[derive(Clone, Copy, Debug)]
pub struct Spring {
    /// 1 stops without a bounce, less than 1 overshoots.
    pub damping: f64,
    pub stiffness: f64,
}

impl Spring {
    /// Where the spring is after `t` seconds, from 0 (start) to 1 (goal).
    pub fn at(self, t: f64) -> f64 {
        let speed = self.stiffness.sqrt();
        let fade = (-self.damping * speed * t).exp();
        if self.damping >= 1.0 {
            return 1.0 - fade * (1.0 + speed * t);
        }
        let swing = speed * (1.0 - self.damping * self.damping).sqrt();
        1.0 - fade * ((swing * t).cos() + self.damping * speed / swing * (swing * t).sin())
    }

    /// Milliseconds until the spring has arrived for good.
    pub fn duration(self) -> u32 {
        (1..3000)
            .rev()
            .find(|ms| (self.at(f64::from(*ms) / 1000.0) - 1.0).abs() > CLOSE_ENOUGH)
            .map_or(1, |ms| ms + 1)
    }

    /// Duration and curve, ready for `transition` or `animation`.
    pub fn css(self) -> String {
        let ms = self.duration();
        let mut curve = format!("{ms}ms linear(0");
        for i in 1..POINTS {
            let t = f64::from(ms) / 1000.0 * f64::from(i) / f64::from(POINTS);
            let _ = write!(curve, ",{}", (self.at(t) * 1000.0).round() / 1000.0);
        }
        curve.push_str(",1)");
        curve
    }
}

/// Material's motion tokens. "Spatial" springs move and reshape things and may
/// bounce. "Effect" springs change colour and opacity and never do.
pub fn tokens(motion: Motion) -> Vec<(&'static str, String)> {
    let spring = |damping, stiffness| Spring { damping, stiffness }.css();
    let spatial = match motion {
        Motion::Off => {
            return [
                "spatial-fast",
                "spatial",
                "spatial-slow",
                "effect-fast",
                "effect",
            ]
            .map(|name| (name, "0s linear".to_owned()))
            .into();
        }
        Motion::Expressive => [(0.6, 800.0), (0.8, 380.0), (0.8, 200.0)],
        Motion::Calm => [(0.9, 1400.0), (0.9, 700.0), (0.9, 300.0)],
    };
    vec![
        ("spatial-fast", spring(spatial[0].0, spatial[0].1)),
        ("spatial", spring(spatial[1].0, spatial[1].1)),
        ("spatial-slow", spring(spatial[2].0, spatial[2].1)),
        ("effect-fast", spring(1.0, 3800.0)),
        ("effect", spring(1.0, 1600.0)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOUNCY: Spring = Spring {
        damping: 0.6,
        stiffness: 800.0,
    };
    const FIRM: Spring = Spring {
        damping: 1.0,
        stiffness: 1600.0,
    };

    #[test]
    fn starts_at_zero_and_arrives() {
        for spring in [BOUNCY, FIRM] {
            assert!(spring.at(0.0).abs() < 1e-9);
            let end = f64::from(spring.duration()) / 1000.0;
            assert!((spring.at(end) - 1.0).abs() <= CLOSE_ENOUGH);
        }
    }

    #[test]
    fn only_the_bouncy_one_overshoots() {
        let highest = |s: Spring| {
            (0..1000)
                .map(|ms| s.at(f64::from(ms) / 1000.0))
                .fold(0.0, f64::max)
        };
        assert!(highest(BOUNCY) > 1.05);
        assert!(highest(FIRM) <= 1.0);
    }

    #[test]
    fn nothing_keeps_the_user_waiting() {
        for motion in [Motion::Expressive, Motion::Calm] {
            for (name, css) in tokens(motion) {
                let ms: u32 = css.split("ms").next().unwrap().parse().unwrap();
                assert!((40..=700).contains(&ms), "{name} takes {ms} ms");
            }
        }
    }

    #[test]
    fn off_means_no_time_at_all() {
        assert!(
            tokens(Motion::Off)
                .iter()
                .all(|(_, css)| css == "0s linear")
        );
    }
}
