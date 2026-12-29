//! RustTube's engine. It runs as WebAssembly in the extension's background page
//! and does everything that needs thinking: colours, motion, the stylesheet, and
//! the decision about each request.
//!
//! JavaScript and Rust share two buffers. JavaScript asks for room with
//! [`input`], writes there, calls one function, and reads the answer at
//! [`output`]. The number a function returns is the length of its answer.

pub mod motion;
pub mod requests;
pub mod settings;
pub mod style;
pub mod theme;

use settings::Settings;
use std::cell::RefCell;

#[derive(Default)]
struct Buffers {
    input: Vec<u8>,
    output: Vec<u8>,
}

thread_local! {
    static BUFFERS: RefCell<Buffers> = RefCell::default();
}

/// Makes room for `len` bytes and says where to write them.
#[unsafe(no_mangle)]
pub extern "C" fn input(len: usize) -> *mut u8 {
    BUFFERS.with_borrow_mut(|b| {
        b.input.clear();
        b.input.resize(len, 0);
        b.input.as_mut_ptr()
    })
}

/// Where the last answer starts.
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    BUFFERS.with_borrow(|b| b.output.as_ptr())
}

fn answer(work: impl FnOnce(&[u8]) -> String) -> usize {
    BUFFERS.with_borrow_mut(|b| {
        b.output = work(&b.input).into_bytes();
        b.output.len()
    })
}

/// Saved settings in, complete and valid settings out.
#[unsafe(no_mangle)]
pub extern "C" fn settings() -> usize {
    answer(|saved| Settings::read(saved).to_json())
}

/// Settings in, the stylesheet for YouTube out.
#[unsafe(no_mangle)]
pub extern "C" fn stylesheet() -> usize {
    answer(|saved| style::page(&Settings::read(saved)))
}

/// Settings in, colours and swatches for the settings window out.
#[unsafe(no_mangle)]
pub extern "C" fn popup() -> usize {
    answer(|saved| style::popup(&Settings::read(saved)))
}

/// Address in, [`requests::Verdict`] out: 0 lets it through, 1 answers it here.
#[unsafe(no_mangle)]
pub extern "C" fn verdict() -> u32 {
    BUFFERS.with_borrow(|b| requests::verdict(&b.input) as u32)
}

/// Thumbnail address in, the address of a smaller one out. Empty if there is none.
#[unsafe(no_mangle)]
pub extern "C" fn thumbnail() -> usize {
    answer(|url| {
        std::str::from_utf8(url)
            .ok()
            .and_then(requests::smaller_thumbnail)
            .unwrap_or_default()
    })
}

/// RGBA pixels in, the colour that suits the picture best out, as `0xRRGGBB`.
#[unsafe(no_mangle)]
pub extern "C" fn seed() -> u32 {
    BUFFERS.with_borrow(|b| theme::seed_from_pixels(&b.input))
}
