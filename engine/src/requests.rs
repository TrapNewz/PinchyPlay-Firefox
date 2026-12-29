//! Which of YouTube's own requests are worth the wait.
//!
//! Only reports about how the page is used are held back. Ads, view counts and
//! watch history are never touched: blocking those breaks things people want,
//! or makes YouTube refuse to play.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Verdict {
    Allow = 0,
    /// Answer with an empty reply on this computer. A plain block would count as
    /// a failure, and YouTube stores failed reports and tries them again.
    AnswerHere = 1,
}

const REPORTS: [&[u8]; 3] = [b"/youtubei/v1/log_event", b"/error_204", b"/csi_204"];

pub fn verdict(url: &[u8]) -> Verdict {
    let Some(rest) = url.strip_prefix(b"https://www.youtube.com") else {
        return Verdict::Allow;
    };
    let path = rest
        .split(|b| matches!(b, b'?' | b'#'))
        .next()
        .unwrap_or(rest);
    if REPORTS.contains(&path) {
        Verdict::AnswerHere
    } else {
        Verdict::Allow
    }
}

/// The 320 pixel version of a video's thumbnail. It exists for every video and
/// has the same shape as the large one. Pictures without a small twin (Shorts,
/// moving previews, channel pictures) give `None`.
pub fn smaller_thumbnail(url: &str) -> Option<String> {
    let path = url.strip_prefix("https://i.ytimg.com/")?;
    let path = path.split(['?', '#']).next()?;
    let mut parts = path.split('/');
    let (folder, id, file) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || !matches!(folder, "vi" | "vi_webp") || id.is_empty() {
        return None;
    }
    let (name, kind) = file.split_once('.')?;
    let (name, live) = name
        .strip_suffix("_live")
        .map_or((name, ""), |n| (n, "_live"));
    matches!(name, "hq720" | "hqdefault" | "sddefault" | "maxresdefault")
        .then(|| format!("https://i.ytimg.com/{folder}/{id}/mqdefault{live}.{kind}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_are_answered_here() {
        for url in [
            "https://www.youtube.com/youtubei/v1/log_event?alt=json",
            "https://www.youtube.com/youtubei/v1/log_event",
            "https://www.youtube.com/error_204?a=b",
            "https://www.youtube.com/csi_204?v=3",
        ] {
            assert_eq!(verdict(url.as_bytes()), Verdict::AnswerHere, "{url}");
        }
    }

    #[test]
    fn everything_people_need_goes_through() {
        for url in [
            "https://www.youtube.com/",
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            "https://www.youtube.com/youtubei/v1/next",
            "https://www.youtube.com/youtubei/v1/feedback",
            "https://www.youtube.com/api/stats/watchtime?ns=yt",
            "https://www.youtube.com/api/stats/playback?ns=yt",
            "https://www.youtube.com/api/stats/ads?ver=2",
            "https://www.youtube.com/ptracking?ei=1",
            "https://www.youtube.com/results?search_query=/youtubei/v1/log_event",
            "https://www.youtube.com.example.org/youtubei/v1/log_event",
            "https://example.org/youtubei/v1/log_event",
        ] {
            assert_eq!(verdict(url.as_bytes()), Verdict::Allow, "{url}");
        }
    }

    #[test]
    fn thumbnails_get_their_small_twin() {
        for (from, to) in [
            ("vi/abc-_1/hq720.jpg?sqp=x&rs=y", "vi/abc-_1/mqdefault.jpg"),
            (
                "vi_webp/abc/maxresdefault.webp",
                "vi_webp/abc/mqdefault.webp",
            ),
            ("vi/abc/hq720_live.jpg", "vi/abc/mqdefault_live.jpg"),
        ] {
            let small = smaller_thumbnail(&format!("https://i.ytimg.com/{from}"));
            assert_eq!(small, Some(format!("https://i.ytimg.com/{to}")));
        }
    }

    #[test]
    fn a_small_thumbnail_is_not_sent_round_again() {
        for url in [
            "https://i.ytimg.com/vi/abc/mqdefault.jpg",
            "https://i.ytimg.com/vi/abc/mqdefault_live.jpg",
            "https://i.ytimg.com/an_webp/abc/mqdefault_6s.webp",
            "https://i.ytimg.com/vi/abc/oardefault.jpg",
            "https://i.ytimg.com/vi/abc/frame0.jpg",
            "https://i.ytimg.com/vi/hq720.jpg",
            "https://i.ytimg.com/vi//hq720.jpg",
            "https://yt3.ggpht.com/vi/abc/hq720.jpg",
        ] {
            assert_eq!(smaller_thumbnail(url), None, "{url}");
        }
    }
}
