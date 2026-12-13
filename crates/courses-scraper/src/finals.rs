//! `--mode finals`: downloads the registrar's final exam schedules into `data/finals/`, where the catalog builder
//! reads them (`<term>.pdf`, or `<term>-<part>.pdf` for a schedule published separately, such as a mini's).
//!
//! The registrar's exams page links the current schedules as PDFs and replaces them in place: rooms are added late
//! in the term, and exams move or are cancelled. The links say the season and the part but not the year, and neither
//! do the dates inside, so the year is the one whose calendar matches the printed weekdays. A schedule is kept only if
//! the builder's own parser reads it, so a change in the registrar's layout leaves the last good copy in place.

use std::path::Path;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, bail};
use courses_index::finals::{extract_text, parse};
use regex::Regex;
use tracing::{info, warn};

const PAGE: &str = "https://www.cmu.edu/hub/registrar/exams-and-grading/index.html";
const USER_AGENT: &str = "cmu-courses-scraper (ScottyLabs; https://cmu.courses)";
/// The schedules are well under a megabyte.
const BODY_LIMIT: u64 = 20 * 1024 * 1024;

/// One schedule the exams page links.
#[derive(Debug, PartialEq, Eq)]
pub struct Link {
    pub url: String,
    /// `F`, `S` or `M`.
    pub season: char,
    /// `mini1` for a schedule published apart from the semester's.
    pub part: Option<String>,
}

static ANCHOR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)<a\b[^>]*\bhref\s*=\s*"([^"]+\.pdf)"[^>]*>(.*?)</a>"#).unwrap()
});
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static MINI: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\bmini[\s-]*([1-6])\b").unwrap());

/// `href` as written on `base`'s page: absolute, from the site's root, or relative with `..` segments.
fn resolve(base: &str, href: &str) -> Option<String> {
    if href.starts_with("https://") || href.starts_with("http://") {
        return Some(href.to_owned());
    }
    let (scheme, rest) = base.split_once("://")?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    if let Some(from_root) = href.strip_prefix('/') {
        return Some(format!("{scheme}://{host}/{from_root}"));
    }
    let mut segments: Vec<&str> = path.split('/').collect();
    // The page's own file name.
    segments.pop();
    for part in href.split('/') {
        match part {
            "." | "" => {}
            ".." => {
                segments.pop()?;
            }
            name => segments.push(name),
        }
    }
    Some(format!("{scheme}://{host}/{}", segments.join("/")))
}

/// The final exam schedules linked from the exams page.
pub fn links(html: &str, base: &str) -> Vec<Link> {
    let mut out: Vec<Link> = Vec::new();
    for a in ANCHOR.captures_iter(html) {
        let text = TAG.replace_all(&a[2], " ").replace("&amp;", "&");
        let lower = text.to_lowercase();
        if !lower.contains("final exam schedule") {
            continue;
        }
        let season = if lower.contains("fall") {
            'F'
        } else if lower.contains("spring") {
            'S'
        } else if lower.contains("summer") {
            'M'
        } else {
            continue;
        };
        // "FALL semester & Mini-2" is the semester's schedule; "FALL Mini-1" is a part of its own.
        let part = if lower.contains("semester") {
            None
        } else {
            MINI.captures(&text).map(|m| format!("mini{}", &m[1]))
        };
        let Some(url) = resolve(base, &a[1]) else {
            continue;
        };
        let link = Link { url, season, part };
        if !out.contains(&link) {
            out.push(link);
        }
    }
    out
}

fn get(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>> {
    let res = agent
        .get(url)
        .call()
        .with_context(|| format!("fetching {url}"))?;
    let status = res.status().as_u16();
    if status != 200 {
        bail!("{url} answered {status}");
    }
    Ok(res
        .into_body()
        .into_with_config()
        .limit(BODY_LIMIT)
        .read_to_vec()?)
}

/// The year whose calendar the schedule's weekdays fit, looking at this year and its neighbors, and its exam count.
fn year_and_count(text: &str, this_year: i64) -> Option<(i64, usize)> {
    [this_year, this_year - 1, this_year + 1]
        .into_iter()
        .find_map(|year| parse(text, year).ok().map(|exams| (year, exams.len())))
}

fn this_year() -> i64 {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    // Near New Year this can be a day off, which is why the neighboring years are tried too.
    1970 + (seconds / 31_556_952) as i64
}

/// Downloads each linked schedule into `dir`, replacing a stored copy only with one that parses and has not lost
/// most of its exams.
pub fn run(dir: &Path) -> Result<()> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(120)))
        .user_agent(USER_AGENT)
        .http_status_as_error(false)
        .build()
        .into();
    let html = String::from_utf8_lossy(&get(&agent, PAGE)?).into_owned();
    let found = links(&html, PAGE);
    if found.is_empty() {
        bail!("no final exam schedule is linked from {PAGE}");
    }
    std::fs::create_dir_all(dir)?;
    for link in found {
        std::thread::sleep(Duration::from_millis(500));
        if let Err(e) = save(&agent, &link, dir) {
            warn!(url = %link.url, error = format!("{e:#}"), "final exam schedule not updated");
        }
    }
    Ok(())
}

fn save(agent: &ureq::Agent, link: &Link, dir: &Path) -> Result<()> {
    let bytes = get(agent, &link.url)?;
    let text = extract_text(&bytes).context("reading the schedule")?;
    let Some((year, exams)) = year_and_count(&text, this_year()) else {
        // Report the parser's reason for the likeliest year.
        parse(&text, this_year()).context("parsing the schedule")?;
        bail!("no year near this one matches the schedule's weekdays");
    };
    let term = format!("{}{:02}", link.season, year % 100);
    let name = match &link.part {
        Some(part) => format!("{term}-{part}.pdf"),
        None => format!("{term}.pdf"),
    };
    let path = dir.join(&name);
    if let Ok(old) = std::fs::read(&path) {
        if old == bytes {
            info!(file = %name, exams, "final exam schedule unchanged");
            return Ok(());
        }
        let before = extract_text(&old)
            .ok()
            .and_then(|t| parse(&t, year).ok())
            .map_or(0, |e| e.len());
        if exams * 2 < before {
            bail!(
                "the new schedule lists {exams} exams, down from {before}; keeping the stored one"
            );
        }
    }
    let tmp = dir.join(format!(".{name}.part"));
    std::fs::write(&tmp, &bytes)?;
    std::fs::rename(&tmp, &path)?;
    info!(file = %name, exams, url = %link.url, "final exam schedule saved");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE_HTML: &str = r#"
<p><a href="../../docs/final-exam-mini.pdf"><strong>FALL Mini-1</strong> Final Exam Schedule (pdf)</a></p>
<p><a class="x" href="../../docs/final-exams.pdf">FALL semester &amp; Mini-2 Final Exam Schedule (pdf)</a></p>
<p><a href="/hub/docs/spring-finals.pdf">Spring semester and Mini-4 Final Exam Schedule</a></p>
<p><a href="https://example.edu/a.pdf">Summer Mini 5 final exam schedule</a></p>
<p><a href="conflict-guidelines.html">Exam Conflict Guidelines</a> <a href="policy.pdf">Policies on Examinations</a></p>
"#;

    #[test]
    fn finds_schedules_and_their_terms() {
        let found = links(PAGE_HTML, PAGE);
        let link = |url: &str, season, part: Option<&str>| Link {
            url: url.to_owned(),
            season,
            part: part.map(str::to_owned),
        };
        assert_eq!(
            found,
            [
                link(
                    "https://www.cmu.edu/hub/docs/final-exam-mini.pdf",
                    'F',
                    Some("mini1")
                ),
                link("https://www.cmu.edu/hub/docs/final-exams.pdf", 'F', None),
                link("https://www.cmu.edu/hub/docs/spring-finals.pdf", 'S', None),
                link("https://example.edu/a.pdf", 'M', Some("mini5")),
            ]
        );
    }

    #[test]
    fn resolves_links() {
        assert_eq!(
            resolve("https://a.edu/x/y/index.html", "z.pdf").as_deref(),
            Some("https://a.edu/x/y/z.pdf")
        );
        assert_eq!(resolve("https://a.edu/index.html", "../z.pdf"), None);
    }

    /// The weekdays pick the year: December 10 is a Thursday in 2026, a Friday in 2027.
    #[test]
    fn dates_without_a_year_pick_the_matching_one() {
        let row = "48222\tA\tSOFT FORM\tThursday, December 10\t05:30 p.m. - 08:30 p.m.\tIn Person\tWEH 5409\tGAROFALO LAURA (lgarofal)\n";
        assert_eq!(year_and_count(row, 2027), Some((2026, 1)));
        assert_eq!(year_and_count(row, 2026), Some((2026, 1)));
        assert_eq!(year_and_count(row, 2030), None);
    }
}
