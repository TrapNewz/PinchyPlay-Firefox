//! PinchyPlay's engine. It runs as WebAssembly in the extension's background page
//! and does everything that needs thinking: colours, motion, the stylesheet, and
//! the decision about each request.
//!
//! JavaScript and Rust share two buffers. JavaScript asks for room with
//! [`input`], writes there, calls one function, and reads the answer at
//! [`output`]. The number a function returns is the length of its answer.

pub mod filters;
pub mod motion;
pub mod requests;
pub mod settings;
pub mod style;
pub mod theme;
pub mod variables;

use filters::{Answer, Blocker};
use settings::Settings;
use std::cell::RefCell;
use variables::Variable;

#[derive(Default)]
struct Buffers {
    input: Vec<u8>,
    output: Vec<u8>,
}

thread_local! {
    static BUFFERS: RefCell<Buffers> = RefCell::default();
    static VARIABLES: RefCell<Vec<Variable>> = const { RefCell::new(Vec::new()) };
    static BLOCKER: RefCell<Option<Blocker>> = const { RefCell::new(None) };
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
    BLOCKER.with_borrow(|blocker| {
        let hide = blocker.as_ref().map_or(&[][..], |b| &b.page.hide);
        VARIABLES.with_borrow(|variables| {
            answer(|saved| style::page(&Settings::read(saved), variables, hide))
        })
    })
}

/// YouTube's color variables in, as a list of [`Variable`]. From now on
/// [`stylesheet`] changes the ones it knows. Out come those, to be saved, or an
/// empty list if this was something else. Then everything stays as it was.
#[unsafe(no_mangle)]
pub extern "C" fn learn() -> usize {
    answer(|all| {
        let learned = variables::learn(serde_json::from_slice(all).unwrap_or_default());
        let json = serde_json::to_string(&learned).unwrap_or_default();
        if !learned.is_empty() {
            VARIABLES.set(learned);
        }
        json
    })
}

/// A whole filter list in, the rules that matter on YouTube out. `trusted` is 1
/// for uBlock's own lists.
#[unsafe(no_mangle)]
pub extern "C" fn pick(trusted: u32) -> usize {
    answer(|list| filters::pick(&String::from_utf8_lossy(list), trusted == 1))
}

/// Picked rules in, [`filters::PageRules`] out. From now on [`check`] uses them.
#[unsafe(no_mangle)]
pub extern "C" fn block() -> usize {
    answer(|rules| {
        let blocker = Blocker::new(&String::from_utf8_lossy(rules));
        let page = serde_json::to_string(&blocker.page).unwrap_or_default();
        BLOCKER.set(Some(blocker));
        page
    })
}

/// Address, page, type and method in, one per line. Out comes 0 to let it
/// through, 1 to block it, or 2 to ask the address in [`output`] instead.
/// `length` tells how long that is.
#[unsafe(no_mangle)]
pub extern "C" fn check() -> u32 {
    let mut verdict = Answer::Allow;
    BLOCKER.with_borrow(|blocker| {
        answer(|request| {
            let request = String::from_utf8_lossy(request);
            let mut part = request.split('\n');
            let mut next = || part.next().unwrap_or_default();
            if let Some(blocker) = blocker {
                verdict = blocker.check(next(), next(), next(), next());
            }
            match &verdict {
                Answer::Rewrite(url) => url.clone(),
                _ => String::new(),
            }
        });
    });
    match verdict {
        Answer::Allow => 0,
        Answer::Block => 1,
        Answer::Rewrite(_) => 2,
    }
}

/// How long the last answer is.
#[unsafe(no_mangle)]
pub extern "C" fn length() -> usize {
    BUFFERS.with_borrow(|b| b.output.len())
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
