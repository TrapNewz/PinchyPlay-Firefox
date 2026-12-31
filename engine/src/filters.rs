//! uBlock Origin's filter lists. They hold some 180,000 rules for the whole web,
//! and only a small part can ever match on YouTube. [`pick`] keeps that part, so
//! the blocker is ready quickly each time Firefox starts. [`Blocker`] uses it.

use adblock::{
    Engine,
    request::Request,
    url_parser::{ResolvesDomain, set_domain_resolver},
};
use serde::Serialize;
use std::collections::HashSet;

/// The page the rules are for.
const SITE: &str = "www.youtube.com";
/// Addresses the extension can see, as in `permissions` in the manifest. Rules
/// about any other address could never match.
const HOSTS: [&str; 6] = [
    "www.youtube.com",
    "i.ytimg.com",
    "googlevideo.com",
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
];

/// What PinchyPlay tells uBlock's lists about itself. Rewriting replies as they
/// come in (`cap_html_filtering`) would hold the page back, so it is not among
/// these. The lists have scriptlets that do the same job without the wait.
const TRUE_HERE: [&str; 2] = ["env_firefox", "ext_ublock"];

/// Keeps the rules of a list that can matter on YouTube, one per line. Only
/// uBlock's own lists are `trusted`: scriptlets run inside the page, so they are
/// not taken from anyone else.
pub fn pick(list: &str, trusted: bool) -> String {
    let mut picked = String::new();
    // For every open !#if: does it let lines through?
    let mut open: Vec<bool> = Vec::new();
    for line in list.lines().map(str::trim) {
        if let Some(condition) = line.strip_prefix("!#if ") {
            open.push(is_true(condition));
        } else if line.starts_with("!#else") {
            if let Some(last) = open.last_mut() {
                *last = !*last;
            }
        } else if line.starts_with("!#endif") {
            open.pop();
        } else if open.iter().all(|o| *o)
            && let Some(rule) = relevant(line, trusted)
        {
            picked.push_str(&rule);
            picked.push('\n');
        }
    }
    picked
}

fn is_true(condition: &str) -> bool {
    condition.split("||").any(|part| {
        part.split("&&").all(|word| {
            let word = word.trim_matches(|c: char| c.is_whitespace() || c == '(' || c == ')');
            match word.strip_prefix('!') {
                Some(name) => !TRUE_HERE.contains(&name.trim()),
                None => TRUE_HERE.contains(&word),
            }
        })
    })
}

/// The rule in the form that is kept, or `None` if it has no business here.
fn relevant(line: &str, trusted: bool) -> Option<String> {
    if line.is_empty() || line.starts_with(['!', '[']) || line.starts_with("# ") {
        return None;
    }
    let Some((sites, mark, body)) = split_page_rule(line) else {
        return network_rule_matters(line).then(|| line.to_owned());
    };
    let exception = match mark {
        "" | "?" => "",
        "@" | "@?" => "@",
        // Scripts and styles in the languages of other ad blockers
        _ => return None,
    };
    let scriptlet = body.starts_with("+js(");
    if body.starts_with('^') || (scriptlet && !trusted) {
        return None;
    }
    let here = match which_sites(sites) {
        Sites::Named => true,
        // General hiding rules were made for other websites, by the thousand.
        Sites::Every => scriptlet,
        Sites::Others => false,
    };
    here.then(|| format!("#{exception}#{body}"))
}

/// Splits `sites##body`, `sites#@#body` and their relatives.
fn split_page_rule(line: &str) -> Option<(&str, &str, &str)> {
    line.match_indices('#').find_map(|(at, _)| {
        let rest = &line[at + 1..];
        let end = rest.find('#').filter(|end| *end <= 3)?;
        rest[..end]
            .bytes()
            .all(|b| matches!(b, b'@' | b'?' | b'$' | b'%'))
            .then(|| (&line[..at], &rest[..end], &rest[end + 1..]))
    })
}

#[derive(PartialEq)]
enum Sites {
    Named,
    Every,
    Others,
}

fn which_sites(list: &str) -> Sites {
    // A pattern for site names. None is about YouTube, and commas in it would
    // be mistaken for the gaps between names.
    if list.starts_with('/') {
        return Sites::Others;
    }
    let mut found = if list.is_empty() || list.split(',').all(|s| s.trim().starts_with('~')) {
        Sites::Every
    } else {
        Sites::Others
    };
    for site in list.split(',').map(str::trim) {
        if let Some(not) = site.strip_prefix('~') {
            if is_here(not) {
                return Sites::Others;
            }
        } else if site == "*" {
            if found == Sites::Others {
                found = Sites::Every;
            }
        } else if is_here(site) {
            found = Sites::Named;
        }
    }
    found
}

/// Does a site name in a rule mean YouTube? `youtube.*` does, too.
fn is_here(name: &str) -> bool {
    match name.strip_suffix(".*") {
        Some(start) => is_part_of(SITE.trim_end_matches(".com"), start),
        None => is_part_of(SITE, name),
    }
}

/// `www.youtube.com` is part of `youtube.com`, and of itself.
fn is_part_of(host: &str, parent: &str) -> bool {
    host.strip_suffix(parent)
        .is_some_and(|rest| rest.is_empty() || rest.ends_with('.'))
}

fn network_rule_matters(rule: &str) -> bool {
    let pattern = rule.strip_prefix("@@").unwrap_or(rule);
    for start in ["domain=", "from="] {
        let list = pattern.match_indices(start).find_map(|(at, _)| {
            let list = &pattern[at + start.len()..];
            pattern[..at]
                .ends_with(['$', ','])
                .then(|| list.split(',').next().unwrap_or(list))
        });
        if let Some(list) = list
            && which_sites(&list.replace('|', ",")) == Sites::Others
        {
            return false;
        }
    }
    let Some(address) = pattern.strip_prefix("||") else {
        return true;
    };
    let end = address
        .find(['/', '^', '$', '?', ':', '|', '*'])
        .unwrap_or(address.len());
    let (host, rest) = address.split_at(end);
    // `||ads.*` and `||ads.` name the start of a host, not all of it.
    let open_end = rest.starts_with('*') || host.ends_with('.') || !host.contains('.');
    open_end
        || HOSTS
            .iter()
            .any(|seen| is_part_of(seen, host) || is_part_of(host, seen))
}

/// What a page needs from the blocker.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRules {
    /// Selectors of things to hide.
    pub hide: Vec<String>,
    /// The same, but only where the text matches: selector and text.
    pub hide_by_text: Vec<(String, String)>,
    /// Scriptlets with their arguments, as they are written in the list.
    pub scriptlets: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub enum Answer {
    Allow,
    Block,
    /// Ask this address instead.
    Rewrite(String),
}

/// Finds `youtube.com` in `www.youtube.com`. The crate can bring a table of
/// every domain ending there is for this, larger than the rest of the engine.
/// All addresses seen here end in one word, so the last two words will do.
struct LastTwoWords;

impl ResolvesDomain for LastTwoWords {
    fn get_host_domain(&self, host: &str) -> (usize, usize) {
        let start = host.rmatch_indices('.').nth(1).map_or(0, |(at, _)| at + 1);
        (start, host.len())
    }
}

pub struct Blocker {
    network: Engine,
    pub page: PageRules,
}

impl Blocker {
    /// Takes what [`pick`] kept, from all lists together.
    pub fn new(rules: &str) -> Self {
        // It stays set, so from the second time on this changes nothing.
        let _ = set_domain_resolver(Box::new(LastTwoWords));
        let (page, network): (Vec<&str>, Vec<&str>) = rules
            .lines()
            .filter(|l| !l.is_empty())
            .partition(|l| l.starts_with("##") || l.starts_with("#@#"));
        Self {
            network: Engine::new_with_list_text(network.join("\n")),
            page: PageRules::new(&page),
        }
    }

    pub fn check(&self, url: &str, source: &str, kind: &str, method: &str) -> Answer {
        let Ok(request) = Request::new(url, source, kind, method) else {
            return Answer::Allow;
        };
        let result = self.network.check_network_request(&request);
        if result.should_block() {
            Answer::Block
        } else {
            result.rewritten_url.map_or(Answer::Allow, Answer::Rewrite)
        }
    }
}

impl PageRules {
    fn new(rules: &[&str]) -> Self {
        let tidy = |body: &str| body.split_whitespace().collect::<Vec<_>>().join(" ");
        let exceptions: HashSet<String> = rules
            .iter()
            .filter_map(|r| r.strip_prefix("#@#"))
            .map(tidy)
            .collect();
        let mut page = Self::default();
        let mut done = HashSet::new();
        for body in rules.iter().filter_map(|r| r.strip_prefix("##")) {
            let tidied = tidy(body);
            if exceptions.contains(&tidied) || !done.insert(tidied) {
                continue;
            }
            if let Some(call) = body.strip_prefix("+js(").and_then(|b| b.strip_suffix(')')) {
                // An exception without a name is about all of them.
                if !exceptions.contains("+js()") {
                    page.scriptlets.push(call.to_owned());
                }
            } else if let Some((selector, text)) = body
                .strip_suffix(')')
                .and_then(|b| b.split_once(":has-text("))
            {
                if is_plain(selector) && !text.contains(":has-text(") {
                    page.hide_by_text
                        .push((selector.to_owned(), text.to_owned()));
                }
            } else if is_plain(body) {
                page.hide.push(body.to_owned());
            }
        }
        page
    }
}

/// Is this something CSS understands by itself? uBlock's extra operators are
/// not, and braces could break out of the rule the selector is put in.
fn is_plain(selector: &str) -> bool {
    const EXTRA: [&str; 14] = [
        ":style(",
        ":remove(",
        ":remove-",
        ":upward(",
        ":matches-",
        ":xpath(",
        ":watch-attr",
        ":min-text-length(",
        ":others(",
        ":has-text(",
        ":contains(",
        ":-abp-",
        ":shadow(",
        ":nth-ancestor(",
    ];
    let count = |c: char| selector.matches(c).count();
    !selector.is_empty()
        && !selector.contains(['{', '}'])
        // An open bracket would swallow the rules that follow.
        && count('(') == count(')')
        && count('[') == count(']')
        && !EXTRA.iter().any(|e| selector.contains(e))
}

#[cfg(test)]
mod tests {
    use super::*;

    const YOUTUBE: &str = "https://www.youtube.com/";

    #[test]
    fn rules_for_other_websites_are_left_out() {
        let list = "\
! a comment
[Adblock Plus 2.0]
||ads.example.com^
||example.com^$domain=youtube.com
||doubleclick.net^$third-party
||youtube.com/pagead/
/banner/ad.
/banner/ad.$domain=example.org
/banner/ad.$domain=~youtube.com
*_ad_$media,domain=youtube.com,3p
example.org##.ad
##.generic-ad
youtube.com##ytd-ad-slot-renderer
www.youtube.com,example.org##.both
~youtube.com##.everywhere-else
music.youtube.com##.music
youtube.*##.any-country";
        assert_eq!(
            pick(list, true),
            "||doubleclick.net^$third-party\n||youtube.com/pagead/\n/banner/ad.\n*_ad_$media,domain=youtube.com,3p\n\
             ##ytd-ad-slot-renderer\n##.both\n##.any-country\n"
        );
    }

    #[test]
    fn the_manifest_allows_the_same_addresses() {
        let manifest: serde_json::Value =
            serde_json::from_str(include_str!("../../extension/manifest.json")).unwrap();
        let allowed: Vec<_> = manifest["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str()?.strip_prefix("https://")?.strip_suffix("/*"))
            .map(|host| host.trim_start_matches("*."))
            .collect();
        assert_eq!(allowed, HOSTS);
    }

    #[test]
    fn conditions_choose_the_part_for_firefox_without_reply_rewriting() {
        let list = "\
!#if env_firefox
!#if !cap_html_filtering
youtube.com##.a
!#else
youtube.com##.b
!#endif
!#else
youtube.com##.c
!#endif
!#if (env_chromium || env_firefox) && !env_mobile
youtube.com##.d
!#endif
youtube.com##.e";
        assert_eq!(pick(list, true), "##.a\n##.d\n##.e\n");
    }

    #[test]
    fn only_trusted_lists_may_run_scriptlets() {
        let rule = "youtube.com##+js(set, adsOn, false)";
        assert_eq!(pick(rule, true), "##+js(set, adsOn, false)\n");
        assert_eq!(pick(rule, false), "");
        assert_eq!(pick("youtube.com#$#abort-on-property-read ads", true), "");
        assert_eq!(pick("youtube.com##^script:has-text(ad)", true), "");
    }

    #[test]
    fn exceptions_and_repeats_are_sorted_out() {
        let rules = "##.ad\n##.ad\n###player-ads\n#@##player-ads\n##+js(set, a, 1)\n##+js(set,  b, 1)\n#@#+js(set, b, 1)";
        let page = PageRules::new(&rules.lines().collect::<Vec<_>>());
        assert_eq!(page.hide, [".ad"]);
        assert_eq!(page.scriptlets, ["set, a, 1"]);
    }

    #[test]
    fn selectors_css_cannot_read_do_not_reach_the_stylesheet() {
        let rules = "##.toast:has-text(/interruptions/)\n##.a:upward(2)\n##.a:style(color: red)\n##.a{}*\n##.a:is(.b\n##.a:has(> .b)";
        let page = PageRules::new(&rules.lines().collect::<Vec<_>>());
        assert_eq!(page.hide, [".a:has(> .b)"]);
        assert_eq!(
            page.hide_by_text,
            [(".toast".to_owned(), "/interruptions/".to_owned())]
        );
    }

    #[test]
    fn requests_are_judged() {
        let blocker = Blocker::new(
            "||doubleclick.net^$third-party\n||youtube.com/pagead/\n@@||youtube.com/pagead/needed\n||youtube.com^$removeparam=pp",
        );
        let check = |url: &str, kind: &str| blocker.check(url, YOUTUBE, kind, "get");
        assert_eq!(
            check(
                "https://googleads.g.doubleclick.net/pagead/id",
                "xmlhttprequest"
            ),
            Answer::Block
        );
        assert_eq!(
            check("https://www.youtube.com/pagead/viewthrough", "image"),
            Answer::Block
        );
        assert_eq!(
            check("https://www.youtube.com/pagead/needed", "image"),
            Answer::Allow
        );
        assert_eq!(
            check(
                "https://www.youtube.com/youtubei/v1/player",
                "xmlhttprequest"
            ),
            Answer::Allow
        );
        assert_eq!(
            check("https://www.youtube.com/watch?v=a&pp=xyz", "main_frame"),
            Answer::Rewrite("https://www.youtube.com/watch?v=a".into())
        );
        assert_eq!(check("not an address", "image"), Answer::Allow);
    }
}
