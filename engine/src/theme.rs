//! Colours. One colour goes in, a whole Material 3 scheme comes out, worked out
//! with Google's own colour maths (the `material-colors` crate).

use crate::settings::{Color, Settings};
use material_colors::{
    color::Rgb,
    dynamic_color::{Platform, SpecVersion},
    hct::Hct,
    image::extract_color,
    scheme::{Scheme, variant::SchemeTonalSpot},
};

/// Shown when a picture has no colour worth using.
const FALLBACK: u32 = 0x42_85f4;

pub const CHOICES: [(Color, &str); 8] = [
    (Color::Blue, "Blue"),
    (Color::Red, "Red"),
    (Color::Yellow, "Yellow"),
    (Color::Green, "Green"),
    (Color::Violet, "Violet"),
    (Color::Mocha, "Mocha"),
    (Color::Video, "From the video"),
    (Color::Custom, "Your own"),
];

/// Every colour the stylesheet may use, by its Material name.
pub type Palette = Vec<(&'static str, Rgb)>;

pub fn palette(settings: &Settings, color: Color, dark: bool) -> Palette {
    let seed = match color {
        Color::Mocha => return mocha(dark),
        Color::Blue => 0x42_85f4,
        Color::Red => 0xea_4335,
        Color::Yellow => 0xfb_bc05,
        Color::Green => 0x34_a853,
        Color::Violet => 0x67_50a4,
        Color::Video => parse(&settings.video),
        Color::Custom => parse(&settings.custom),
    };
    let scheme = SchemeTonalSpot::with_spec(
        Hct::new(Rgb::from_u32(seed)),
        dark,
        None,
        SpecVersion::Spec2025,
        Platform::Phone,
    );
    let s = Scheme::from(scheme.scheme);
    vec![
        ("primary", s.primary),
        ("on-primary", s.on_primary),
        ("primary-container", s.primary_container),
        ("on-primary-container", s.on_primary_container),
        ("secondary-container", s.secondary_container),
        ("on-secondary-container", s.on_secondary_container),
        ("tertiary", s.tertiary),
        ("surface", s.surface),
        ("surface-low", s.surface_container_low),
        ("surface-container", s.surface_container),
        ("surface-high", s.surface_container_high),
        ("surface-highest", s.surface_container_highest),
        ("on-surface", s.on_surface),
        ("on-surface-variant", s.on_surface_variant),
        ("outline", s.outline),
        ("outline-variant", s.outline_variant),
        ("inverse-surface", s.inverse_surface),
        ("inverse-on-surface", s.inverse_on_surface),
    ]
}

/// Catppuccin's own colours: Mocha when dark, Latte when light. A scheme worked
/// out from its mauve would lose the blue-grey background people pick it for.
fn mocha(dark: bool) -> Palette {
    let c = |dark_color, light_color| Rgb::from_u32(if dark { dark_color } else { light_color });
    vec![
        ("primary", c(0xcb_a6f7, 0x88_39ef)),
        ("on-primary", c(0x11_111b, 0xff_ffff)),
        ("primary-container", c(0x58_4a78, 0xe3_d3fb)),
        ("on-primary-container", c(0xed_dfff, 0x3b_1470)),
        ("secondary-container", c(0x45_475a, 0xd3_d7e6)),
        ("on-secondary-container", c(0xcd_d6f4, 0x3a_3d55)),
        ("tertiary", c(0xf5_c2e7, 0xb0_3d8f)),
        ("surface", c(0x1e_1e2e, 0xef_f1f5)),
        ("surface-low", c(0x23_2334, 0xe9_ecf2)),
        ("surface-container", c(0x28_293b, 0xe6_e9ef)),
        ("surface-high", c(0x31_3244, 0xdc_e0e8)),
        ("surface-highest", c(0x3b_3c50, 0xcc_d0da)),
        ("on-surface", c(0xcd_d6f4, 0x33_3650)),
        ("on-surface-variant", c(0xba_c2de, 0x4c_4f69)),
        ("outline", c(0x7f_849c, 0x7c_7f93)),
        ("outline-variant", c(0x45_475a, 0xbc_c0cc)),
        ("inverse-surface", c(0xcd_d6f4, 0x33_3650)),
        ("inverse-on-surface", c(0x1e_1e2e, 0xef_f1f5)),
    ]
}

fn parse(hex: &str) -> u32 {
    u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(FALLBACK)
}

/// The colour that suits a picture best, the way Android picks one from a
/// wallpaper.
pub fn seed_from_pixels(rgba: &[u8]) -> u32 {
    let pixels: Vec<Rgb> = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .filter(|p| p[3] == 255)
        .map(|p| Rgb::new(p[0], p[1], p[2]))
        .collect();
    if pixels.is_empty() {
        return FALLBACK;
    }
    let Rgb { red, green, blue } = extract_color(&pixels);
    u32::from_be_bytes([0, red, green, blue])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(palette: &Palette, name: &str) -> Rgb {
        palette.iter().find(|(n, _)| *n == name).unwrap().1
    }

    fn contrast(a: Rgb, b: Rgb) -> f64 {
        let light = |c: Rgb| {
            let part = |v: u8| {
                let v = f64::from(v) / 255.0;
                if v <= 0.04045 {
                    v / 12.92
                } else {
                    ((v + 0.055) / 1.055).powf(2.4)
                }
            };
            0.2126 * part(c.red) + 0.7152 * part(c.green) + 0.0722 * part(c.blue)
        };
        let (a, b) = (light(a), light(b));
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }

    #[test]
    fn text_is_readable_in_every_colour() {
        let settings = Settings::default();
        for (color, name) in CHOICES {
            for dark in [false, true] {
                let p = palette(&settings, color, dark);
                for (text, behind) in [
                    ("on-surface", "surface"),
                    ("on-surface", "surface-highest"),
                    ("on-surface-variant", "surface"),
                    ("on-surface-variant", "surface-high"),
                    ("on-primary", "primary"),
                    ("on-primary-container", "primary-container"),
                    ("on-secondary-container", "secondary-container"),
                    ("inverse-on-surface", "inverse-surface"),
                    ("primary", "surface"),
                ] {
                    let ratio = contrast(get(&p, text), get(&p, behind));
                    assert!(
                        ratio >= 4.5,
                        "{name}, dark {dark}: {text} on {behind} is {ratio:.2}"
                    );
                }
            }
        }
    }

    #[test]
    fn every_palette_has_the_same_names() {
        let names = |c| {
            palette(&Settings::default(), c, true)
                .into_iter()
                .map(|(n, _)| n)
                .collect::<Vec<_>>()
        };
        for (color, _) in CHOICES {
            assert_eq!(names(color), names(Color::Blue));
        }
    }

    #[test]
    fn a_red_picture_gives_a_red_seed() {
        let red: Vec<u8> = [200, 30, 30, 255].repeat(400);
        let [_, r, g, b] = seed_from_pixels(&red).to_be_bytes();
        assert!(r > 150 && g < 90 && b < 90, "{r} {g} {b}");
    }

    #[test]
    fn pictures_without_colour_still_give_one() {
        assert_eq!(seed_from_pixels(&[]), FALLBACK);
        assert_eq!(seed_from_pixels(&[0; 40]), FALLBACK);
        seed_from_pixels(&[128, 128, 128, 255].repeat(100));
    }
}
