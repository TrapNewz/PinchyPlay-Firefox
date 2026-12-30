//! YouTube's color variables. Their names are scrambled (`--tffc2fd3a644f6275`)
//! and may be different after any update of YouTube, but the pair of colors a
//! variable has in dark and light mode gives away what it is for.

use serde::{Deserialize, Serialize};
use std::fmt::Write;

/// Name, color in dark mode, color in light mode, as YouTube writes them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Variable(pub String, pub String, pub String);

/// Dark, light, and what takes their place. See-through colors stay that way:
/// YouTube lays them over text and pictures.
const ROLES: [(&str, &str, &str); 17] = [
    ("#f1f1f1", "#0f0f0f", "var(--rt-on-surface)"),
    ("#fff", "#000", "var(--rt-on-surface)"),
    ("#aaa", "#606060", "var(--rt-on-surface-variant)"),
    ("#717171", "#909090", "var(--rt-outline)"),
    ("#0f0f0f", "#fff", "var(--rt-surface)"),
    // The top bar, with a blur behind it. One color needs no blur.
    (
        "rgba(15,15,15,0.8)",
        "rgba(255,255,255,0.9)",
        "var(--rt-surface)",
    ),
    ("#181818", "#f9f9f9", "var(--rt-surface-low)"),
    ("#212121", "#fff", "var(--rt-surface-container)"),
    ("#282828", "#fff", "var(--rt-surface-container)"),
    ("#3f3f3f", "#e5e5e5", "var(--rt-outline-variant)"),
    ("#3ea6ff", "#065fd4", "var(--rt-primary)"),
    ("#65b8ff", "#0556bf", "var(--rt-primary)"),
    ("#263850", "#def1ff", "var(--rt-secondary-container)"),
    ("#def1ff", "#263850", "var(--rt-on-secondary-container)"),
    (
        "rgba(255,255,255,0.1)",
        "rgba(0,0,0,0.05)",
        "color-mix(in srgb,var(--rt-on-surface) 9%,transparent)",
    ),
    (
        "rgba(255,255,255,0.1)",
        "rgba(0,0,0,0.1)",
        "color-mix(in srgb,var(--rt-on-surface) 10%,transparent)",
    ),
    (
        "rgba(255,255,255,0.2)",
        "rgba(0,0,0,0.1)",
        "color-mix(in srgb,var(--rt-on-surface) 16%,transparent)",
    ),
];

impl Variable {
    fn role(&self) -> Option<&'static str> {
        let tidy = |color: &str| color.replace(' ', "").to_ascii_lowercase();
        let (dark, light) = (tidy(&self.1), tidy(&self.2));
        ROLES
            .iter()
            .find(|(d, l, _)| *d == dark && *l == light)
            .map(|(.., role)| *role)
    }

    /// The name goes into the stylesheet, so it must be nothing but a name.
    fn has_safe_name(&self) -> bool {
        self.0.strip_prefix("--").is_some_and(|name| {
            !name.is_empty()
                && name
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
    }
}

/// Keeps the variables PinchyPlay changes. The first one is a `probe`: YouTube
/// sets it and PinchyPlay does not, so if it is gone, the names are new.
pub fn learn(all: Vec<Variable>) -> Vec<Variable> {
    let (known, other): (Vec<_>, Vec<_>) = all
        .into_iter()
        .filter(Variable::has_safe_name)
        .partition(|v| v.role().is_some());
    match other.into_iter().next() {
        // Without the main text color this was not YouTube's list of colors.
        Some(probe) if known.iter().any(|v| v.role() == Some(ROLES[0].2)) => {
            std::iter::once(probe).chain(known).collect()
        }
        _ => Vec::new(),
    }
}

/// The declarations that give YouTube's variables PinchyPlay's colors.
pub fn css(variables: &[Variable]) -> String {
    variables.iter().fold(String::new(), |mut css, variable| {
        if let Some(role) = variable.role() {
            let _ = write!(css, "{}:{role}!important;", variable.0);
        }
        css
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn variable(name: &str, dark: &str, light: &str) -> Variable {
        Variable(name.into(), dark.into(), light.into())
    }

    #[test]
    fn a_variable_is_known_by_its_two_colors() {
        let learned = learn(vec![
            variable("--ta", "#f1f1f1", "#0f0f0f"),
            variable("--tb", "#fff", "#fff"),
            variable("--tc", "rgba(255, 255, 255, 0.2)", "rgba(0, 0, 0, 0.1)"),
            variable("--td", "#123456", "#654321"),
        ]);
        let names: Vec<_> = learned.iter().map(|v| v.0.as_str()).collect();
        assert_eq!(names, ["--tb", "--ta", "--tc"]);
        assert!(css(&learned).starts_with("--ta:var(--rt-on-surface)!important;--tc:color-mix("));
        assert_eq!(learn(learned.clone()), learned);
    }

    #[test]
    fn something_else_teaches_nothing() {
        assert!(learn(vec![]).is_empty());
        assert!(
            learn(vec![
                variable("--x", "#fff", "#fff"),
                variable("--y", "#aaa", "#606060")
            ])
            .is_empty()
        );
    }

    #[test]
    fn a_name_cannot_smuggle_css() {
        let learned = learn(vec![
            variable("--ok", "#f1f1f1", "#0f0f0f"),
            variable("--p", "#fff", "#fff"),
            variable("--a}body{display:none", "#f1f1f1", "#0f0f0f"),
            variable("color", "#f1f1f1", "#0f0f0f"),
        ]);
        assert_eq!(learned.len(), 2);
    }
}
