//! Search-engine files and what crawlers read of each page (ADR 25), begun as a port of Courseweave's
//! `scripts/build-seo.ts`. The website is a single-page app, so every page's HTML is the same `index.html`; this
//! module serves it with the page's own title, description, canonical link, Open Graph tags and schema.org data in
//! the head, and a plain copy of what the page shows at the top of the body, which the app removes when it starts.
//! It also answers with the right status: 404 for an address that isn't a page, and a redirect to a page's one
//! address. Only public catalog data is used: the relational tables, which hold nothing else, and public documents.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::LazyLock,
};

use anyhow::Context;
use axum::{
    Extension,
    extract::{Path as UrlPath, Query},
    http::{HeaderName, HeaderValue, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use courses_catalog::{Lookup, Reader};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;

use crate::{
    db::course_id_from_code,
    error::{ApiError, ApiResult},
    state::AppState,
};

const DESCRIPTION_MAX: usize = 158;
const SITE_NAME: &str = "CMU Courses";
const UNIVERSITY: &str = "Carnegie Mellon University";
/// Sections listed in a course's plain copy, and courses under "required by".
const SECTIONS_MAX: usize = 30;
const REQUIRED_BY_MAX: usize = 60;
/// A course worth a page: described in the catalog, or offered in a term. `c` is the `courses` table.
const WORTH_A_PAGE: &str = "(coalesce(trim(c.description), '') <> '' \
    OR EXISTS (SELECT 1 FROM offerings o WHERE o.course_id = c.id))";

/// Titles and descriptions the website shows too, from the file both read.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Texts {
    site_name: String,
    home: Text,
    /// For a department's courses; `{name}` is the department.
    department: Text,
    /// The tools' pages, by path.
    pages: BTreeMap<String, Text>,
}

#[derive(Deserialize)]
struct Text {
    title: String,
    description: String,
}

static TEXTS: LazyLock<Texts> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../sites/web/src/lib/core/seo.json"))
        .expect("sites/web/src/lib/core/seo.json is valid")
});

/// Schedule of Classes department codes and their names, as the website names them
/// (`sites/web/src/lib/core/departments.ts`; a test keeps the two alike).
const DEPARTMENTS: &[(&str, &str)] = &[
    ("AEM", "Arts & Entertainment Management"),
    ("ARC", "Architecture"),
    ("ART", "Art"),
    ("BMD", "Biomedical Engineering"),
    ("BSC", "Biological Sciences"),
    ("BUS", "Business (Tepper)"),
    ("BXA", "BXA Intercollege Programs"),
    ("CB", "Computational Biology"),
    ("CEE", "Civil & Environmental Engineering"),
    ("CFA", "CFA Interdisciplinary"),
    ("CHE", "Chemical Engineering"),
    ("CIT", "CIT Interdisciplinary"),
    ("CMU", "University-Wide Studies"),
    ("CMY", "Chemistry"),
    ("CS", "Computer Science"),
    ("CST", "Institute for Politics & Strategy"),
    ("DES", "Design"),
    ("DRA", "Drama"),
    ("ECE", "Electrical & Computer Engineering"),
    ("ECO", "Economics"),
    ("ENG", "English"),
    ("EPP", "Engineering & Public Policy"),
    ("ETC", "Entertainment Technology Center"),
    ("H00", "Dietrich College General Education"),
    ("HC", "Heinz College"),
    ("HCI", "Human-Computer Interaction"),
    ("HIS", "History"),
    ("HSS", "Dietrich College Interdisciplinary"),
    ("IED", "Study Abroad & Exchange"),
    ("III", "Integrated Innovation Institute"),
    ("INI", "Information Networking Institute"),
    ("ISM", "Information Systems Management"),
    ("ISP", "Information Systems"),
    ("LCL", "Languages, Cultures & Applied Linguistics"),
    ("LTI", "Language Technologies Institute"),
    ("MCS", "MCS Interdisciplinary"),
    ("MED", "Heinz Executive Education"),
    ("MEG", "Mechanical Engineering"),
    ("MIS", "Miscellaneous"),
    ("MLG", "Machine Learning"),
    ("MSC", "Mathematical Sciences"),
    ("MSE", "Materials Science & Engineering"),
    ("MUS", "Music"),
    ("NSI", "Neuroscience Institute"),
    ("NVS", "Naval Science"),
    ("PE", "Physical Education"),
    ("PHI", "Philosophy"),
    ("PHY", "Physics"),
    ("PMP", "Public Management"),
    ("PPP", "Public Policy & Management"),
    ("PSY", "Psychology"),
    ("ROB", "Robotics"),
    ("S3D", "Software & Societal Systems"),
    ("SCS", "SCS Interdisciplinary"),
    ("SDS", "Social & Decision Sciences"),
    ("STA", "Statistics & Data Science"),
    ("STU", "StuCo"),
];

/// A department's name; a code that isn't listed names itself.
pub fn department_name(code: &str) -> &str {
    DEPARTMENTS
        .iter()
        .find(|(c, _)| *c == code)
        .map_or(code, |(_, name)| name)
}

/// The built website.
pub struct Site {
    pub dir: PathBuf,
    template: String,
}

impl Site {
    pub fn load(dir: &Path) -> anyhow::Result<Self> {
        let index = dir.join("index.html");
        let template = std::fs::read_to_string(&index)
            .with_context(|| format!("reading {} (STATIC_DIR)", index.display()))?;
        Ok(Self {
            dir: dir.to_owned(),
            template,
        })
    }
}

// ---- Text ----

pub fn escape_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// Collapses whitespace and cuts at a word boundary, with `...` when cut.
pub fn clip(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        return flat;
    }
    let cut: String = flat.chars().take(max - 3).collect();
    let floor = max * 3 / 5;
    let at = cut.rfind(' ').filter(|&i| i >= floor).unwrap_or(cut.len());
    format!(
        "{}...",
        cut[..at].trim_end_matches(|c: char| c.is_whitespace() || ",;:.".contains(c))
    )
}

fn number(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{n:.0}")
    } else {
        n.to_string()
    }
}

fn units(units: Option<f64>, max: Option<f64>) -> String {
    match (units, max) {
        (None, _) => "variable units".into(),
        (Some(u), Some(max)) if max > u => format!("{}-{} units", number(u), number(max)),
        (Some(u), _) => format!("{} {}", number(u), if u == 1.0 { "unit" } else { "units" }),
    }
}

fn count(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// `630` as `10:30 AM`.
fn clock(minutes: i64) -> String {
    let (h, m) = (minutes.div_euclid(60) % 24, minutes.rem_euclid(60));
    let hour = if h % 12 == 0 { 12 } else { h % 12 };
    format!("{hour}:{m:02} {}", if h < 12 { "AM" } else { "PM" })
}

/// Meeting days as the catalog stores them, Monday `0` to Sunday `6`: `024` is `Mon, Wed, Fri`.
fn day_names(days: &str) -> String {
    const NAMES: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    days.bytes()
        .filter_map(|b| NAMES.get(usize::from(b.wrapping_sub(b'0'))).copied())
        .collect::<Vec<_>>()
        .join(", ")
}

/// Course codes written in `text`, such as `15-122`, in order and once each.
fn codes_in(text: &str) -> Vec<String> {
    let b = text.as_bytes();
    let digit = |i: usize| b.get(i).is_some_and(u8::is_ascii_digit);
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i + 6 <= b.len() {
        let code = digit(i)
            && digit(i + 1)
            && b[i + 2] == b'-'
            && digit(i + 3)
            && digit(i + 4)
            && digit(i + 5)
            && !(i > 0 && digit(i - 1))
            && !digit(i + 6);
        if code {
            let found = &text[i..i + 6];
            if !out.iter().any(|c| c == found) {
                out.push(found.to_owned());
            }
            i += 6;
        } else {
            i += 1;
        }
    }
    out
}

/// `text` escaped, with each course code in `pages` linked to its page.
fn link_codes(text: &str, pages: &HashSet<String>) -> String {
    let mut out = String::with_capacity(text.len() + 64);
    let mut rest = text;
    while let Some(code) = codes_in(rest).into_iter().next() {
        // `codes_in` reads left to right, so its first code is the first in `rest`; find where it stands alone.
        let mut from = 0;
        let at = loop {
            let Some(i) = rest[from..].find(&code).map(|i| i + from) else {
                break None;
            };
            let b = rest.as_bytes();
            let alone = !(i > 0 && b[i - 1].is_ascii_digit())
                && !b.get(i + 6).is_some_and(u8::is_ascii_digit);
            if alone {
                break Some(i);
            }
            from = i + 1;
        };
        let Some(at) = at else { break };
        out.push_str(&escape_html(&rest[..at]));
        if pages.contains(&code) {
            out.push_str(&format!("<a href=\"/course/{code}\">{code}</a>"));
        } else {
            out.push_str(&code);
        }
        rest = &rest[at + 6..];
    }
    out.push_str(&escape_html(rest));
    out
}

/// JSON for a `<script>` element: `<` escaped so the text can't close it.
fn script_json(value: &serde_json::Value) -> String {
    value.to_string().replace('<', "\\u003c")
}

/// A value for a query string: letters, digits and `-._~` as they are, the rest percent-encoded.
fn encode_query(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn department_path(code: &str) -> String {
    format!("/?dept={}", encode_query(code))
}

/// Catalog entries titled with just their number would be empty pages.
fn looks_like_code(title: &str) -> bool {
    let t = title.trim();
    course_id_from_code(t).is_some() && t.len() <= 6
}

// ---- A page's head and plain copy ----

/// What a page tells search engines and link previews.
#[derive(Debug, Default)]
pub struct Page {
    /// The page's name, without the site's: the Open Graph title and the start of `<title>`.
    pub name: String,
    /// The whole `<title>`, when it isn't `name | CMU Courses`.
    pub title: Option<String>,
    pub description: String,
    /// The one address to file the page under, as a path with its query (`/course/15-122`). `None` keeps the page
    /// out of search engines.
    pub canonical: Option<String>,
    pub json_ld: Vec<serde_json::Value>,
    /// The page's content as plain HTML, for readers that don't run the app.
    pub body: String,
}

impl Page {
    fn title(&self) -> String {
        self.title
            .clone()
            .unwrap_or_else(|| format!("{} | {SITE_NAME}", self.name))
    }
}

/// Removes `<tag ...>` elements whose text matches `pred`.
fn strip_tags(html: &str, tag: &str, pred: impl Fn(&str) -> bool) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find(tag) {
        let Some(len) = rest[start..].find('>') else {
            break;
        };
        let element = &rest[start..=start + len];
        out.push_str(&rest[..start]);
        if !pred(element) {
            out.push_str(element);
        }
        rest = &rest[start + len + 1..];
    }
    out.push_str(rest);
    out
}

/// `index.html` with a page's head tags and plain copy, or `None` when the template doesn't have the expected shape.
pub fn render(template: &str, origin: &str, page: &Page) -> Option<String> {
    let description = escape_html(&page.description);
    let origin_attr = escape_html(origin);
    let address = page
        .canonical
        .as_deref()
        .map(|path| escape_html(&format!("{origin}{path}")));
    let mut head: Vec<String> = Vec::new();
    if let Some(url) = &address {
        head.push(format!("<link rel=\"canonical\" href=\"{url}\" />"));
    }
    // `data-for` tells the website this description is already this address's, so it leaves it alone.
    head.push(format!(
        "<meta name=\"description\" content=\"{description}\" data-for=\"{}\" />",
        escape_html(page.canonical.as_deref().unwrap_or(""))
    ));
    head.push("<meta property=\"og:type\" content=\"website\" />".to_owned());
    head.push(format!(
        "<meta property=\"og:site_name\" content=\"{SITE_NAME}\" />"
    ));
    if let Some(url) = &address {
        head.push(format!("<meta property=\"og:url\" content=\"{url}\" />"));
    }
    head.push(format!(
        "<meta property=\"og:title\" content=\"{}\" />",
        escape_html(&page.name)
    ));
    head.push(format!(
        "<meta property=\"og:description\" content=\"{description}\" />"
    ));
    // The website's social image (sites/web/static/og-image.png), at its full address as Open Graph wants it.
    head.push(format!(
        "<meta property=\"og:image\" content=\"{origin_attr}/og-image.png\" />"
    ));
    head.push("<meta property=\"og:image:width\" content=\"1200\" />".to_owned());
    head.push("<meta property=\"og:image:height\" content=\"630\" />".to_owned());
    head.push(format!(
        "<meta property=\"og:image:alt\" content=\"{SITE_NAME}: search courses, plan schedules and degrees\" />"
    ));
    for value in &page.json_ld {
        head.push(format!(
            "<script type=\"application/ld+json\">{}</script>",
            script_json(value)
        ));
    }

    // The website's own description, canonical link and social tags give way to the page's.
    let html = strip_tags(template, "<meta", |el| {
        el.contains("name=\"description\"") || el.contains("property=\"og:")
    });
    let mut html = strip_tags(&html, "<link", |el| el.contains("rel=\"canonical\""));
    let title_tag = format!("<title>{}</title>", escape_html(&page.title()));
    match (html.find("<title>"), html.find("</title>")) {
        (Some(start), Some(end)) if end > start => {
            html.replace_range(start..end + "</title>".len(), &title_tag);
        }
        _ => {
            let at = html.find("</head>")?;
            html.insert_str(at, &format!("  {title_tag}\n  "));
        }
    }
    let at = html.find("</head>")?;
    html.insert_str(at, &format!("  {}\n  ", head.join("\n    ")));
    if !page.body.is_empty() {
        let body = html.find("<body")?;
        let open_end = body + html[body..].find('>')? + 1;
        // The app removes this when it starts (sites/web/src/routes/+layout.svelte); app.html hides it before that
        // wherever scripts run.
        html.insert_str(
            open_end,
            &format!("\n    <div id=\"static-content\">{}</div>", page.body),
        );
    }
    Some(html)
}

fn breadcrumbs(origin: &str, trail: &[(&str, Option<String>)]) -> serde_json::Value {
    let items: Vec<serde_json::Value> = trail
        .iter()
        .enumerate()
        .map(|(i, (name, path))| {
            let mut item = serde_json::json!({
                "@type": "ListItem",
                "position": i + 1,
                "name": name,
            });
            if let Some(path) = path {
                item["item"] = format!("{origin}{path}").into();
            }
            item
        })
        .collect();
    serde_json::json!({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": items,
    })
}

/// The links every plain copy ends with, so each page leads to the rest of the site.
fn site_links() -> String {
    let tools: String = TEXTS
        .pages
        .iter()
        .map(|(path, text)| format!(" <a href=\"{path}\">{}</a>", escape_html(&text.title)))
        .collect();
    format!("<nav><a href=\"/\">{SITE_NAME}</a>{tools}</nav>")
}

// ---- Courses ----

#[derive(Debug, Default)]
pub struct SeoSection {
    /// `Lecture 1`, `Section A`.
    pub label: String,
    /// `Mon, Wed, Fri 10:00 AM to 10:50 AM`, one for each meeting with a set time.
    pub meetings: Vec<String>,
}

/// A term's name and a course's sections in it.
pub type TermSections = (String, Vec<SeoSection>);

/// A course's public fields, as its page's head and plain copy need them.
#[derive(Debug, Default)]
pub struct SeoCourse {
    pub code: String,
    pub title: String,
    /// The department's code, as the catalog has it.
    pub department: Option<String>,
    pub units: Option<f64>,
    pub units_max: Option<f64>,
    pub description: Option<String>,
    pub prerequisites: Option<String>,
    pub corequisites: Option<String>,
    /// Term names, newest first.
    pub offered: Vec<String>,
    /// The newest term with sections, and its sections.
    pub sections: Option<TermSections>,
    /// How many sections that term has; `sections` holds the first of them.
    pub section_count: usize,
    /// Courses whose prerequisites name this one: code and title.
    pub required_by: Vec<(String, String)>,
    /// Codes named in the requisites that have a page.
    pub linked: HashSet<String>,
}

fn units_text(c: &SeoCourse) -> String {
    units(c.units, c.units_max)
}

fn requisite(text: &Option<String>) -> Option<&str> {
    text.as_deref()
        .map(str::trim)
        .filter(|p| !p.is_empty() && !p.eq_ignore_ascii_case("none"))
}

fn described(c: &SeoCourse) -> Option<&str> {
    c.description.as_deref().filter(|d| !d.trim().is_empty())
}

/// The search snippet: what the course is, then the start of its description.
pub fn course_description(c: &SeoCourse) -> String {
    let lead = format!("{} {}, {} at {UNIVERSITY}.", c.code, c.title, units_text(c));
    let text = match described(c) {
        Some(d) => format!("{lead} {d}"),
        None => format!("{lead} Prerequisites, sections and requirements on {SITE_NAME}."),
    };
    clip(&text, DESCRIPTION_MAX)
}

fn course_body(c: &SeoCourse, name: &str) -> String {
    let mut out = String::from("<main>");
    let department = c.department.as_deref().filter(|d| !d.trim().is_empty());
    if let Some(code) = department {
        out.push_str(&format!(
            "<p><a href=\"/\">{SITE_NAME}</a> &rsaquo; <a href=\"{}\">{}</a></p>",
            escape_html(&department_path(code)),
            escape_html(department_name(code))
        ));
    }
    out.push_str(&format!("<h1>{}</h1>", escape_html(name)));
    out.push_str(&format!(
        "<p>{}{}, {UNIVERSITY}</p>",
        escape_html(&units_text(c)),
        department
            .map(|d| format!(", {}", escape_html(department_name(d))))
            .unwrap_or_default()
    ));
    if let Some(d) = described(c) {
        out.push_str(&format!("<p>{}</p>", escape_html(d)));
    }
    out.push_str(&format!(
        "<h2>Prerequisites</h2><p>{}</p>",
        requisite(&c.prerequisites)
            .map(|p| link_codes(p, &c.linked))
            .unwrap_or_else(|| "None listed".to_owned())
    ));
    if let Some(co) = requisite(&c.corequisites) {
        out.push_str(&format!(
            "<h2>Corequisites</h2><p>{}</p>",
            link_codes(co, &c.linked)
        ));
    }
    if !c.offered.is_empty() {
        out.push_str(&format!(
            "<h2>Semesters offered</h2><p>{}</p>",
            escape_html(&c.offered.join(", "))
        ));
    }
    if let Some((term, sections)) = &c.sections {
        out.push_str(&format!("<h2>{} sections</h2><ul>", escape_html(term)));
        for s in sections {
            let when = if s.meetings.is_empty() {
                "time to be announced".to_owned()
            } else {
                s.meetings.join("; ")
            };
            out.push_str(&format!(
                "<li>{}: {}</li>",
                escape_html(&s.label),
                escape_html(&when)
            ));
        }
        out.push_str("</ul>");
        if c.section_count > sections.len() {
            let more = c.section_count - sections.len();
            out.push_str(&format!(
                "<p>And {more} more {}.</p>",
                if more == 1 { "section" } else { "sections" }
            ));
        }
    }
    if !c.required_by.is_empty() {
        out.push_str(&format!(
            "<h2>Courses that list {} as a prerequisite</h2><ul>",
            escape_html(&c.code)
        ));
        for (code, title) in &c.required_by {
            out.push_str(&format!(
                "<li><a href=\"/course/{}\">{} {}</a></li>",
                escape_html(code),
                escape_html(code),
                escape_html(title)
            ));
        }
        out.push_str("</ul>");
    }
    out.push_str(&site_links());
    out.push_str("</main>");
    out
}

/// A course's page: its head tags, schema.org `Course` and breadcrumbs, and its plain copy.
pub fn course_meta(origin: &str, c: &SeoCourse) -> Page {
    let path = format!("/course/{}", c.code);
    let url = format!("{origin}{path}");
    let name = format!("{} {}", c.code, c.title);
    let description = course_description(c);
    let mut ld = serde_json::json!({
        "@context": "https://schema.org",
        "@type": "Course",
        "name": c.title,
        "courseCode": c.code,
        "url": url,
        // Google's course list wants a description on every course; one without a catalog description says what
        // it is.
        "description": described(c).map_or_else(|| description.clone(), |d| clip(d, 1000)),
        "provider": {
            "@type": "CollegeOrUniversity",
            "name": UNIVERSITY,
            "sameAs": "https://www.cmu.edu",
        },
    });
    if let Some(p) = requisite(&c.prerequisites) {
        ld["coursePrerequisites"] = p.into();
    }
    if let (Some(u), None) = (c.units, c.units_max.filter(|max| Some(*max) > c.units)) {
        ld["numberOfCredits"] = u.into();
    }
    let mut trail = vec![(SITE_NAME, Some("/".to_owned()))];
    if let Some(code) = c.department.as_deref().filter(|d| !d.trim().is_empty()) {
        trail.push((department_name(code), Some(department_path(code))));
    }
    trail.push((name.as_str(), None));
    let crumbs = breadcrumbs(origin, &trail);
    Page {
        body: course_body(c, &name),
        name,
        title: None,
        description,
        canonical: Some(path),
        json_ld: vec![ld, crumbs],
    }
}

/// `index.html` for a course's page.
#[cfg(test)]
pub fn course_page(template: &str, origin: &str, c: &SeoCourse) -> Option<String> {
    render(template, origin, &course_meta(origin, c))
}

/// The codes among `codes` that have a page.
fn with_pages(db: &Connection, codes: &[String]) -> ApiResult<HashSet<String>> {
    if codes.is_empty() {
        return Ok(HashSet::new());
    }
    let marks = vec!["?"; codes.len()].join(", ");
    let mut stmt = db.prepare(&format!(
        "SELECT c.code, c.title FROM courses c WHERE c.code IN ({marks}) AND {WORTH_A_PAGE}"
    ))?;
    let rows = stmt.query_map(rusqlite::params_from_iter(codes), |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    let mut out = HashSet::new();
    for row in rows {
        let (code, title) = row?;
        if !looks_like_code(&title) {
            out.insert(code);
        }
    }
    Ok(out)
}

/// The sections of the newest term that has any, lectures first, and how many there are in all.
fn load_sections(db: &Connection, id: &str) -> ApiResult<(Option<TermSections>, usize)> {
    let term: Option<(String, String)> = db
        .query_row(
            "SELECT t.id, t.name FROM terms t
             WHERE EXISTS (SELECT 1 FROM sections s WHERE s.term_id = t.id AND s.course_id = ?)
             ORDER BY t.position LIMIT 1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let Some((term_id, term_name)) = term else {
        return Ok((None, 0));
    };
    // Lectures first, then the rest, each by name.
    let mut stmt = db.prepare_cached(
        "SELECT s.name, s.kind, m.days, m.start, m.end FROM sections s
         LEFT JOIN meetings m ON m.term_id = s.term_id AND m.course_id = s.course_id AND m.section = s.name
         WHERE s.term_id = ? AND s.course_id = ?
         ORDER BY s.kind <> 'lecture', s.name, m.position",
    )?;
    let rows = stmt.query_map([term_id.as_str(), id], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, Option<String>>(2)?,
            r.get::<_, Option<i64>>(3)?,
            r.get::<_, Option<i64>>(4)?,
        ))
    })?;
    let mut sections: Vec<SeoSection> = Vec::new();
    let mut last: Option<String> = None;
    for row in rows {
        let (name, kind, days, start, end) = row?;
        if last.as_deref() != Some(name.as_str()) {
            let kind = if kind == "lecture" {
                "Lecture"
            } else {
                "Section"
            };
            sections.push(SeoSection {
                label: format!("{kind} {name}"),
                meetings: vec![],
            });
            last = Some(name);
        }
        if let (Some(days), Some(start), Some(end), Some(section)) = (
            days.filter(|d| !d.is_empty()),
            start,
            end,
            sections.last_mut(),
        ) {
            let text = format!("{} {} to {}", day_names(&days), clock(start), clock(end));
            if !section.meetings.contains(&text) {
                section.meetings.push(text);
            }
        }
    }
    let total = sections.len();
    sections.truncate(SECTIONS_MAX);
    Ok((Some((term_name, sections)), total))
}

pub fn load_course(db: &Connection, id: &str) -> ApiResult<Option<SeoCourse>> {
    let course = db
        .query_row(
            "SELECT code, title, department, units, units_max, description, prerequisites, corequisites
             FROM courses WHERE id = ?",
            [id],
            |r| {
                Ok(SeoCourse {
                    code: r.get(0)?,
                    title: r.get(1)?,
                    department: r.get(2)?,
                    units: r.get(3)?,
                    units_max: r.get(4)?,
                    description: r.get(5)?,
                    prerequisites: r.get(6)?,
                    corequisites: r.get(7)?,
                    ..SeoCourse::default()
                })
            },
        )
        .optional()?;
    let Some(mut course) = course else {
        return Ok(None);
    };
    let mut stmt = db.prepare_cached(
        "SELECT t.name FROM offerings o JOIN terms t ON t.id = o.term_id WHERE o.course_id = ? ORDER BY t.position",
    )?;
    course.offered = stmt
        .query_map([id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    (course.sections, course.section_count) = load_sections(db, id)?;

    let mut stmt = db.prepare_cached(&format!(
        "SELECT c.code, c.title FROM courses c
         WHERE c.id <> ?1 AND c.prerequisites LIKE '%' || ?2 || '%' AND {WORTH_A_PAGE}
         ORDER BY c.code LIMIT {REQUIRED_BY_MAX}"
    ))?;
    let rows = stmt.query_map([id, course.code.as_str()], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (code, title) = row?;
        if !looks_like_code(&title) {
            course.required_by.push((code, title));
        }
    }

    let mut named = codes_in(course.prerequisites.as_deref().unwrap_or(""));
    for code in codes_in(course.corequisites.as_deref().unwrap_or("")) {
        if !named.contains(&code) {
            named.push(code);
        }
    }
    course.linked = with_pages(db, &named)?;
    Ok(Some(course))
}

// ---- The home page and departments ----

/// Departments with a course worth a page, as code, name and how many, by name.
fn departments(db: &Connection) -> ApiResult<Vec<(String, String, usize)>> {
    let mut stmt = db.prepare_cached(&format!(
        "SELECT c.department, c.title FROM courses c
         WHERE coalesce(trim(c.department), '') <> '' AND {WORTH_A_PAGE}"
    ))?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for row in rows {
        let (department, title) = row?;
        if !looks_like_code(&title) {
            *counts.entry(department).or_default() += 1;
        }
    }
    let mut out: Vec<(String, String, usize)> = counts
        .into_iter()
        .map(|(code, n)| {
            let name = department_name(&code).to_owned();
            (code, name, n)
        })
        .collect();
    out.sort_by_key(|(_, name, _)| name.to_lowercase());
    Ok(out)
}

fn home_meta(origin: &str, departments: &[(String, String, usize)]) -> Page {
    let mut body = format!(
        "<main><h1>{SITE_NAME}</h1><p>{}</p><h2>Tools</h2><ul>",
        escape_html(&TEXTS.home.description)
    );
    for (path, text) in &TEXTS.pages {
        body.push_str(&format!(
            "<li><a href=\"{path}\">{}</a>: {}</li>",
            escape_html(&text.title),
            escape_html(&text.description)
        ));
    }
    body.push_str("</ul><h2>Courses by department</h2><ul>");
    for (code, name, n) in departments {
        body.push_str(&format!(
            "<li><a href=\"{}\">{}</a> ({})</li>",
            escape_html(&department_path(code)),
            escape_html(name),
            count(*n, "course", "courses")
        ));
    }
    body.push_str("</ul></main>");
    Page {
        name: SITE_NAME.to_owned(),
        title: Some(TEXTS.home.title.clone()),
        description: TEXTS.home.description.clone(),
        canonical: Some("/".to_owned()),
        // The site's name for search results, which Google reads from the home page only.
        json_ld: vec![serde_json::json!({
            "@context": "https://schema.org",
            "@type": "WebSite",
            "name": SITE_NAME,
            "url": format!("{origin}/"),
            "potentialAction": {
                "@type": "SearchAction",
                "target": format!("{origin}/?q={{search_term_string}}"),
                "query-input": "required name=search_term_string",
            },
        })],
        body,
    }
}

/// A department's courses worth a page: code, title, units and the most units.
type DepartmentCourse = (String, String, Option<f64>, Option<f64>);

fn department_courses(db: &Connection, department: &str) -> ApiResult<Vec<DepartmentCourse>> {
    let mut stmt = db.prepare_cached(&format!(
        "SELECT c.code, c.title, c.units, c.units_max FROM courses c
         WHERE c.department = ? AND {WORTH_A_PAGE} ORDER BY c.code"
    ))?;
    let rows = stmt.query_map([department], |r| {
        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
    })?;
    let mut out: Vec<DepartmentCourse> = Vec::new();
    for row in rows {
        let row: DepartmentCourse = row?;
        if !looks_like_code(&row.1) {
            out.push(row);
        }
    }
    Ok(out)
}

fn department_meta(origin: &str, code: &str, courses: &[DepartmentCourse]) -> Page {
    let department = department_name(code);
    let name = TEXTS.department.title.replace("{name}", department);
    let path = department_path(code);
    let mut body = format!(
        "<main><p><a href=\"/\">{SITE_NAME}</a></p><h1>{}</h1><p>{} at {UNIVERSITY}.</p><ul>",
        escape_html(&name),
        count(courses.len(), "course", "courses")
    );
    for (course, title, low, high) in courses {
        body.push_str(&format!(
            "<li><a href=\"/course/{course}\">{course} {}</a>, {}</li>",
            escape_html(title),
            units(*low, *high)
        ));
    }
    body.push_str("</ul>");
    body.push_str(&site_links());
    body.push_str("</main>");
    let list: Vec<serde_json::Value> = courses
        .iter()
        .enumerate()
        .map(|(i, (course, ..))| {
            serde_json::json!({
                "@type": "ListItem",
                "position": i + 1,
                "url": format!("{origin}/course/{course}"),
            })
        })
        .collect();
    Page {
        json_ld: vec![
            serde_json::json!({
                "@context": "https://schema.org",
                "@type": "ItemList",
                "name": name,
                "numberOfItems": courses.len(),
                "itemListElement": list,
            }),
            breadcrumbs(
                origin,
                &[(SITE_NAME, Some("/".to_owned())), (department, None)],
            ),
        ],
        description: TEXTS.department.description.replace("{name}", department),
        canonical: Some(path),
        title: None,
        name,
        body,
    }
}

// ---- The tools' pages and final exams ----

fn tool_meta(path: &str) -> Option<Page> {
    let text = TEXTS.pages.get(path)?;
    Some(Page {
        name: text.title.clone(),
        title: None,
        description: text.description.clone(),
        canonical: Some(path.to_owned()),
        json_ld: vec![],
        body: format!(
            "<main><p><a href=\"/\">{SITE_NAME}</a></p><h1>{}</h1><p>{}</p>{}</main>",
            escape_html(&text.title),
            escape_html(&text.description),
            site_links()
        ),
    })
}

/// A page with nothing for search engines: someone's own, or one that needs a sign-in. Its link preview still says
/// what it is.
fn private_meta(name: &str, description: &str) -> Page {
    Page {
        name: name.to_owned(),
        description: description.to_owned(),
        ..Page::default()
    }
}

#[derive(Deserialize)]
struct Exam {
    #[serde(rename = "courseId")]
    course_id: String,
    #[serde(default)]
    section: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    date: String,
    start: Option<i64>,
    end: Option<i64>,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    location: String,
}

/// `2026-12-13` as `Sun, Dec 13`.
fn exam_date(date: &str) -> String {
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
        .map(|d| d.format("%a, %b %-d").to_string())
        .unwrap_or_else(|_| date.to_owned())
}

/// The final exam schedule of `wanted`, or of the newest term that has one: the term's name and its exams.
fn load_finals(r: &Reader, wanted: Option<&str>) -> ApiResult<Option<(String, Vec<Exam>)>> {
    let db = r.connection();
    let mut stmt = db.prepare_cached(
        "SELECT t.id, t.name FROM terms t
         WHERE EXISTS (SELECT 1 FROM documents d WHERE d.name = 'finals/' || t.id AND d.audience = 'public')
         ORDER BY t.position",
    )?;
    let terms: Vec<(String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let Some((id, name)) = wanted
        .and_then(|w| terms.iter().find(|(id, _)| id == w))
        .or(terms.first())
        .cloned()
    else {
        return Ok(None);
    };
    let Lookup::Found(doc) = r.document(&format!("finals/{id}"), false)? else {
        return Ok(None);
    };
    let exams: Vec<Exam> =
        serde_json::from_slice(&courses_catalog::gunzip(&doc.gzip)?).map_err(ApiError::internal)?;
    Ok(Some((name, exams)))
}

/// The final exam schedule's page. Whichever term it shows, it is filed under `/finals`, where the newest is.
fn finals_meta(
    term: Option<(String, Vec<Exam>)>,
    titles: &HashMap<String, (String, String)>,
) -> Option<Page> {
    let text = TEXTS.pages.get("/finals")?;
    let mut body = format!(
        "<main><p><a href=\"/\">{SITE_NAME}</a></p><h1>{}</h1><p>{}</p>",
        escape_html(&text.title),
        escape_html(&text.description)
    );
    if let Some((name, exams)) = term {
        body.push_str(&format!(
            "<h2>{} final exams</h2><p>{} at {UNIVERSITY}.</p>\
             <table><thead><tr><th>Course</th><th>Section</th><th>Date</th><th>Time</th><th>Room</th></tr></thead><tbody>",
            escape_html(&name),
            count(exams.len(), "exam", "exams")
        ));
        for exam in &exams {
            let course = match titles.get(&exam.course_id) {
                Some((code, title)) => format!(
                    "<a href=\"/course/{}\">{} {}</a>",
                    escape_html(code),
                    escape_html(code),
                    escape_html(title)
                ),
                None => escape_html(&format!("{} {}", exam.course_id, exam.title)),
            };
            let time = match (exam.start, exam.end) {
                (Some(start), Some(end)) => format!("{} to {}", clock(start), clock(end)),
                _ => String::new(),
            };
            let room = if exam.mode.eq_ignore_ascii_case("cancelled") {
                "Cancelled".to_owned()
            } else {
                escape_html(&exam.location)
            };
            body.push_str(&format!(
                "<tr><td>{course}</td><td>{}</td><td>{}</td><td>{time}</td><td>{room}</td></tr>",
                escape_html(&exam.section),
                escape_html(&exam_date(&exam.date))
            ));
        }
        body.push_str("</tbody></table>");
    }
    body.push_str(&site_links());
    body.push_str("</main>");
    Some(Page {
        name: text.title.clone(),
        description: text.description.clone(),
        canonical: Some("/finals".to_owned()),
        body,
        ..Page::default()
    })
}

/// Every course with a page, by id: its code and title.
fn course_titles(db: &Connection) -> ApiResult<HashMap<String, (String, String)>> {
    let mut stmt = db.prepare_cached(&format!(
        "SELECT c.id, c.code, c.title FROM courses c WHERE {WORTH_A_PAGE}"
    ))?;
    let rows = stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    let mut out = HashMap::new();
    for row in rows {
        let (id, code, title) = row?;
        if !looks_like_code(&title) {
            out.insert(id, (code, title));
        }
    }
    Ok(out)
}

// ---- Responses ----

fn site(state: &AppState) -> ApiResult<&Site> {
    state
        .site
        .as_ref()
        .ok_or_else(|| ApiError::not_found("No website is served here."))
}

/// The app's page. One kept out of search engines says so in a header, which stays true however the app changes
/// the document afterward.
fn html_response(status: StatusCode, html: String, indexed: bool) -> Response {
    let mut response = (
        status,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            ),
            // A page is checked again each time, so a deploy shows at once; an error is never kept.
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static(if status == StatusCode::OK {
                    "no-cache"
                } else {
                    "no-store"
                }),
            ),
        ],
        html,
    )
        .into_response();
    if !indexed {
        response.headers_mut().insert(
            HeaderName::from_static("x-robots-tag"),
            HeaderValue::from_static("noindex"),
        );
    }
    response
}

fn page_response(state: &AppState, status: StatusCode, page: &Page) -> ApiResult<Response> {
    let site = site(state)?;
    let html = render(&site.template, &state.origin, page).unwrap_or_else(|| site.template.clone());
    Ok(html_response(
        status,
        html,
        status == StatusCode::OK && page.canonical.is_some(),
    ))
}

/// A permanent redirect to a page's one address.
fn moved(to: &str) -> Response {
    match HeaderValue::from_str(to) {
        Ok(location) => (
            StatusCode::MOVED_PERMANENTLY,
            [
                (header::LOCATION, location),
                (header::CACHE_CONTROL, HeaderValue::from_static("no-cache")),
            ],
        )
            .into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

fn with_query(path: &str, uri: &Uri) -> String {
    match uri.query() {
        Some(query) if !query.is_empty() => format!("{path}?{query}"),
        _ => path.to_owned(),
    }
}

fn not_found_page(state: &AppState) -> ApiResult<Response> {
    page_response(
        state,
        StatusCode::NOT_FOUND,
        &private_meta(
            "Page not found",
            "There is no page at this address. It may have moved, or the link may be mistyped.",
        ),
    )
}

/// A course's page, when the course is worth one.
async fn course_meta_for(state: &AppState, id: String) -> ApiResult<Option<Page>> {
    let origin = state.origin.clone();
    state
        .catalog
        .with(move |r| {
            Ok(load_course(r.connection(), &id)?
                .filter(|c| !looks_like_code(&c.title))
                .map(|c| course_meta(&origin, &c)))
        })
        .await
}

/// A course's page. A code written another way (`15122`) redirects to the page's address; a course the catalog
/// doesn't have is a 404, which the app shows as "course not found".
pub async fn course(
    Extension(state): Extension<AppState>,
    UrlPath(code): UrlPath<String>,
    uri: Uri,
) -> ApiResult<Response> {
    site(&state)?;
    let Some(id) = course_id_from_code(&code) else {
        return not_found_page(&state);
    };
    let exists = {
        let id = id.clone();
        state
            .catalog
            .with(move |r| {
                Ok(r.connection()
                    .query_row("SELECT code FROM courses WHERE id = ?", [id], |r| {
                        r.get::<_, String>(0)
                    })
                    .optional()?)
            })
            .await?
    };
    let Some(canonical) = exists else {
        return not_found_page(&state);
    };
    if canonical != code {
        return Ok(moved(&with_query(&format!("/course/{canonical}"), &uri)));
    }
    match course_meta_for(&state, id).await? {
        Some(page) => page_response(&state, StatusCode::OK, &page),
        // In the catalog by number only: the app has a page for it, with nothing a search engine should keep.
        None => page_response(
            &state,
            StatusCode::OK,
            &private_meta(&code, &TEXTS.home.description),
        ),
    }
}

/// The course list. Narrowed to one department it's that department's page; with a course open beside the list
/// it's that course's; with anything else in the address it's still the home page, filed under `/`.
pub async fn home(
    Extension(state): Extension<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    site(&state)?;
    if let Some(id) = query.get("course").and_then(|c| course_id_from_code(c))
        && let Some(page) = course_meta_for(&state, id).await?
    {
        return page_response(&state, StatusCode::OK, &page);
    }
    let searching = query.get("q").is_some_and(|q| !q.trim().is_empty());
    let department = query
        .get("dept")
        .map(|d| d.trim().to_owned())
        .filter(|d| !d.is_empty() && !d.contains(',') && !searching && !query.contains_key("req"));
    let origin = state.origin.clone();
    let page = state
        .catalog
        .with(move |r| {
            if let Some(code) = department {
                let courses = department_courses(r.connection(), &code)?;
                if !courses.is_empty() {
                    return Ok(department_meta(&origin, &code, &courses));
                }
            }
            Ok(home_meta(&origin, &departments(r.connection())?))
        })
        .await?;
    page_response(&state, StatusCode::OK, &page)
}

async fn finals_response(state: &AppState, term: Option<String>) -> ApiResult<Response> {
    let page = state
        .catalog
        .with(move |r| {
            let finals = load_finals(r, term.as_deref())?;
            Ok(finals_meta(finals, &course_titles(r.connection())?))
        })
        .await?;
    match page {
        Some(page) => page_response(state, StatusCode::OK, &page),
        None => not_found_page(state),
    }
}

/// The final exam schedule. The app shows it in a dialog on the schedules page, where `/finals` sends it; this is
/// the same schedule as a plain table.
pub async fn finals(
    Extension(state): Extension<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    site(&state)?;
    finals_response(&state, query.get("term").cloned()).await
}

/// The schedule planner, or the final exam schedule when its dialog is open (`?finals=1`).
pub async fn schedules(
    Extension(state): Extension<AppState>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    site(&state)?;
    if query.get("finals").map(String::as_str) == Some("1") {
        return finals_response(&state, query.get("term").cloned()).await;
    }
    tool(Extension(state), Uri::from_static("/schedules")).await
}

/// One of the tools' pages (`seo.json`), by its path.
pub async fn tool(Extension(state): Extension<AppState>, uri: Uri) -> ApiResult<Response> {
    site(&state)?;
    match tool_meta(uri.path()) {
        Some(page) => page_response(&state, StatusCode::OK, &page),
        None => not_found_page(&state),
    }
}

/// The app's pages that are someone's own or need a sign-in: served, and kept out of search engines.
pub async fn private(Extension(state): Extension<AppState>, uri: Uri) -> ApiResult<Response> {
    site(&state)?;
    let path = uri.path();
    let (name, description) = if path.starts_with("/schedules/shared/") {
        (
            "Shared schedule",
            "A Carnegie Mellon class schedule, shared from CMU Courses.",
        )
    } else if path.starts_with("/invite/") {
        (
            "Friend invite",
            "An invitation to share class schedules on CMU Courses.",
        )
    } else if path.starts_with("/instructors") {
        (
            "Instructors",
            "Who teaches what at Carnegie Mellon, for signed-in CMU students.",
        )
    } else if path.starts_with("/requisites/") {
        (
            "Prerequisites",
            TEXTS.pages["/requisites"].description.as_str(),
        )
    } else if path.starts_with("/profile") {
        ("Profile", TEXTS.home.description.as_str())
    } else {
        (TEXTS.site_name.as_str(), TEXTS.home.description.as_str())
    };
    page_response(&state, StatusCode::OK, &private_meta(name, description))
}

/// `/index.html` is the home page.
pub async fn index_html() -> Response {
    moved("/")
}

/// An address that is no file and no page: without its trailing slash when it has one, or else a 404 with the
/// app's page, which says "page not found".
pub async fn not_found(Extension(state): Extension<AppState>, uri: Uri) -> ApiResult<Response> {
    let path = uri.path();
    if path.len() > 1 && path.ends_with('/') && !path.starts_with("//") {
        return Ok(moved(&with_query(path.trim_end_matches('/'), &uri)));
    }
    not_found_page(&state)
}

// ---- The sitemap and robots.txt ----

pub fn sitemap_xml(urls: &[(String, Option<String>)]) -> String {
    let rows: Vec<String> = urls
        .iter()
        .map(|(loc, lastmod)| {
            let lastmod = lastmod
                .as_deref()
                .map(|d| format!("<lastmod>{d}</lastmod>"))
                .unwrap_or_default();
            format!("  <url><loc>{}</loc>{lastmod}</url>", escape_html(loc))
        })
        .collect();
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n{}\n</urlset>\n",
        rows.join("\n")
    )
}

/// The date at the start of a timestamp, as `YYYY-MM-DD`.
fn build_date(value: Option<String>) -> Option<String> {
    let v = value?;
    let date = v.get(..10)?;
    let b = date.as_bytes();
    let ok = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    ok.then(|| date.to_owned())
}

/// When each term's data was last built, from the catalog's summary of its inputs.
fn term_dates(inputs: Option<String>) -> HashMap<String, String> {
    let Some(value) = inputs.and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
    else {
        return HashMap::new();
    };
    value["terms"]
        .as_object()
        .map(|terms| {
            terms
                .iter()
                .filter_map(|(id, term)| {
                    let date = build_date(term["generatedAt"].as_str().map(str::to_owned))?;
                    Some((id.clone(), date))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// The home page, the tools, each department's courses and every course worth a page. A course's date is when the
/// newest term offering it was last built, which is when its page last changed; the lists carry the catalog's.
pub async fn sitemap(Extension(state): Extension<AppState>) -> ApiResult<Response> {
    let origin = state.origin.clone();
    let xml = state
        .catalog
        .with(move |r| {
            let built = build_date(r.meta("generated_at")?);
            let terms = term_dates(r.meta("inputs")?);
            let mut urls = vec![(format!("{origin}/"), built.clone())];
            for path in TEXTS.pages.keys() {
                let dated = (path == "/finals").then(|| built.clone()).flatten();
                urls.push((format!("{origin}{path}"), dated));
            }
            for (code, ..) in departments(r.connection())? {
                urls.push((format!("{origin}{}", department_path(&code)), built.clone()));
            }
            let mut stmt = r.connection().prepare(&format!(
                "SELECT c.code, c.title,
                    (SELECT o.term_id FROM offerings o JOIN terms t ON t.id = o.term_id
                     WHERE o.course_id = c.id ORDER BY t.position LIMIT 1)
                 FROM courses c WHERE {WORTH_A_PAGE} ORDER BY c.id"
            ))?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            })?;
            for row in rows {
                let (code, title, term) = row?;
                if !looks_like_code(&title) {
                    let lastmod = term.and_then(|t| terms.get(&t).cloned());
                    urls.push((format!("{origin}/course/{code}"), lastmod));
                }
            }
            Ok(sitemap_xml(&urls))
        })
        .await?;
    Ok((
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/xml; charset=utf-8"),
            ),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=3600"),
            ),
        ],
        xml,
    )
        .into_response())
}

/// What crawlers may fetch. The API stays open to them, because a crawler that runs the app needs the catalog to
/// see a page as visitors do; its responses say `noindex` themselves (`app::guard`), as the pages kept out of
/// search engines do. Only sign-in and syllabus files, which answer crawlers with nothing, are closed.
pub fn robots_txt(origin: &str) -> String {
    format!(
        "User-agent: *\nDisallow: /auth/\nDisallow: /api/syllabi/\n\nSitemap: {origin}/sitemap.xml\n"
    )
}

pub async fn robots(Extension(state): Extension<AppState>) -> Response {
    (
        StatusCode::OK,
        [
            (
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/plain; charset=utf-8"),
            ),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=3600"),
            ),
        ],
        robots_txt(&state.origin),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    pub const TEMPLATE: &str = "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"description\" content=\"Generic\" />\n    <meta property=\"og:title\" content=\"Generic\" />\n    <title>CMU Courses</title>\n  </head>\n  <body data-sveltekit-preload-data=\"hover\">\n    <div style=\"display: contents\"></div>\n  </body>\n</html>\n";

    fn course() -> SeoCourse {
        SeoCourse {
            code: "15-122".into(),
            title: "Principles of <script>alert(1)</script> & \"Computation\"".into(),
            department: Some("CS".into()),
            units: Some(12.0),
            description: Some("Uses </script><script>alert(2)</script> and ' quotes".into()),
            prerequisites: Some("15-112 (min C) or 02-120 <b>".into()),
            corequisites: Some("21-127".into()),
            offered: vec!["Spring 2027".into(), "Fall 2026".into()],
            sections: Some((
                "Spring 2027".into(),
                vec![
                    SeoSection {
                        label: "Lecture 1".into(),
                        meetings: vec!["Mon, Wed, Fri 10:00 AM to 10:50 AM".into()],
                    },
                    SeoSection {
                        label: "Section A".into(),
                        meetings: vec![],
                    },
                ],
            )),
            section_count: 5,
            required_by: vec![("15-210".into(), "Parallel <Data> Structures".into())],
            linked: HashSet::from(["15-112".to_owned(), "21-127".to_owned()]),
            ..SeoCourse::default()
        }
    }

    /// The schema.org blocks in a page, in order.
    fn json_ld(html: &str) -> Vec<serde_json::Value> {
        let open = "application/ld+json\">";
        html.match_indices(open)
            .map(|(at, _)| {
                let start = at + open.len();
                let end = html[start..].find("</script>").unwrap() + start;
                serde_json::from_str(&html[start..end]).unwrap()
            })
            .collect()
    }

    #[test]
    fn injects_escaped_head_tags_and_a_plain_copy() {
        let html = course_page(TEMPLATE, "https://cmu.courses", &course()).unwrap();
        assert!(
            html.contains("<link rel=\"canonical\" href=\"https://cmu.courses/course/15-122\" />")
        );
        assert!(html.contains(
            "<title>15-122 Principles of &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;Computation&quot; | CMU Courses</title>"
        ));
        assert!(!html.contains("Generic"));
        assert!(!html.contains("<script>alert"));
        assert!(html.contains("\\u003c/script>\\u003cscript>alert(2)"));
        assert!(html.contains("&#39; quotes"));
        assert!(html.contains("data-for=\"/course/15-122\""));
        assert!(html.contains(
            "<meta property=\"og:image\" content=\"https://cmu.courses/og-image.png\" />"
        ));
        assert!(html.contains(
            "<meta property=\"og:url\" content=\"https://cmu.courses/course/15-122\" />"
        ));

        // The plain copy: where the course sits, what it needs, when it meets and what it leads to.
        assert!(html.contains("<div id=\"static-content\"><main><p><a href=\"/\">CMU Courses</a> &rsaquo; <a href=\"/?dept=CS\">Computer Science</a></p><h1>15-122 Principles"));
        assert!(html.contains("<p>12 units, Computer Science, Carnegie Mellon University</p>"));
        assert!(html.contains(
            "<h2>Prerequisites</h2><p><a href=\"/course/15-112\">15-112</a> (min C) or 02-120 &lt;b&gt;</p>"
        ));
        assert!(html.contains("<h2>Corequisites</h2><p><a href=\"/course/21-127\">21-127</a></p>"));
        assert!(html.contains("<h2>Semesters offered</h2><p>Spring 2027, Fall 2026</p>"));
        assert!(html.contains(
            "<h2>Spring 2027 sections</h2><ul><li>Lecture 1: Mon, Wed, Fri 10:00 AM to 10:50 AM</li><li>Section A: time to be announced</li></ul><p>And 3 more sections.</p>"
        ));
        assert!(html.contains(
            "<li><a href=\"/course/15-210\">15-210 Parallel &lt;Data&gt; Structures</a></li>"
        ));
        assert!(html.contains("<a href=\"/schedules\">Schedule planner</a>"));

        let ld = json_ld(&html);
        assert_eq!(ld.len(), 2);
        assert_eq!(ld[0]["@type"], "Course");
        assert_eq!(ld[0]["courseCode"], "15-122");
        assert_eq!(ld[0]["numberOfCredits"], 12.0);
        assert_eq!(ld[0]["provider"]["name"], "Carnegie Mellon University");
        assert_eq!(ld[0]["coursePrerequisites"], "15-112 (min C) or 02-120 <b>");
        assert_eq!(ld[1]["@type"], "BreadcrumbList");
        let crumbs = ld[1]["itemListElement"].as_array().unwrap();
        assert_eq!(crumbs.len(), 3);
        assert_eq!(crumbs[1]["name"], "Computer Science");
        assert_eq!(crumbs[1]["item"], "https://cmu.courses/?dept=CS");
        assert!(crumbs[2].get("item").is_none());
    }

    #[test]
    fn a_course_without_a_description_still_describes_itself() {
        let c = SeoCourse {
            code: "15-122".into(),
            title: "Imperative".into(),
            units: Some(4.5),
            units_max: Some(12.0),
            ..SeoCourse::default()
        };
        let page = course_meta("https://x", &c);
        assert_eq!(
            page.json_ld[0]["description"],
            "15-122 Imperative, 4.5-12 units at Carnegie Mellon University. Prerequisites, sections and requirements on CMU Courses."
        );
        // Variable units aren't one number of credits.
        assert!(page.json_ld[0].get("numberOfCredits").is_none());
        assert!(
            page.body
                .contains("<h2>Prerequisites</h2><p>None listed</p>")
        );
        assert!(!page.body.contains("&rsaquo;"));
    }

    #[test]
    fn pages_kept_out_of_search_have_no_canonical_link() {
        let html = render(TEMPLATE, "https://x", &private_meta("Profile", "Yours.")).unwrap();
        assert!(html.contains("<title>Profile | CMU Courses</title>"));
        assert!(!html.contains("rel=\"canonical\""));
        assert!(!html.contains("og:url"));
        assert!(!html.contains("static-content"));
        assert!(html.contains("<meta property=\"og:image\" content=\"https://x/og-image.png\" />"));
    }

    #[test]
    fn unexpected_templates_fall_back() {
        assert!(course_page("<html>no head</html>", "https://x", &course()).is_none());
    }

    #[test]
    fn descriptions_are_clipped_at_words() {
        let long = "word ".repeat(100);
        let clipped = clip(&long, 40);
        assert!(
            clipped.len() <= 40 && clipped.ends_with("word..."),
            "{clipped}"
        );
        assert_eq!(clip("  short   text ", 40), "short text");
        let mut c = course();
        c.units = Some(4.5);
        c.units_max = Some(12.0);
        assert_eq!(units_text(&c), "4.5-12 units");
        assert_eq!(units(Some(1.0), None), "1 unit");
        assert_eq!(units(None, None), "variable units");
        assert!(course_description(&c).len() <= DESCRIPTION_MAX);
    }

    #[test]
    fn course_codes_in_requisites_are_found_and_linked() {
        assert_eq!(
            codes_in("(15-122 and 21-127) or 15-122, not 115-1223 or 2026-12-13"),
            ["15-122", "21-127"]
        );
        let pages = HashSet::from(["15-122".to_owned()]);
        assert_eq!(
            link_codes("15-122 & 21-127 <x>", &pages),
            "<a href=\"/course/15-122\">15-122</a> &amp; 21-127 &lt;x&gt;"
        );
        // A longer number that contains a code isn't one.
        assert_eq!(
            link_codes("115-1223 then 15-122", &pages),
            "115-1223 then <a href=\"/course/15-122\">15-122</a>"
        );
        assert_eq!(link_codes("no codes", &pages), "no codes");
    }

    #[test]
    fn times_and_days_read_as_people_write_them() {
        assert_eq!(clock(600), "10:00 AM");
        assert_eq!(clock(0), "12:00 AM");
        assert_eq!(clock(750), "12:30 PM");
        assert_eq!(clock(1230), "8:30 PM");
        assert_eq!(day_names("024"), "Mon, Wed, Fri");
        assert_eq!(day_names("6"), "Sun");
        assert_eq!(exam_date("2026-12-13"), "Sun, Dec 13");
        assert_eq!(exam_date("soon"), "soon");
    }

    #[test]
    fn the_home_page_names_the_site_and_lists_the_departments() {
        let page = home_meta(
            "https://x",
            &[
                ("CS".into(), "Computer Science".into(), 157),
                ("Art & Design".into(), "Art & Design".into(), 1),
            ],
        );
        assert_eq!(page.title(), TEXTS.home.title);
        assert_eq!(page.canonical.as_deref(), Some("/"));
        assert_eq!(page.json_ld[0]["@type"], "WebSite");
        assert_eq!(page.json_ld[0]["url"], "https://x/");
        assert!(
            page.body
                .contains("<li><a href=\"/?dept=CS\">Computer Science</a> (157 courses)</li>")
        );
        assert!(page.body.contains(
            "<li><a href=\"/?dept=Art%20%26%20Design\">Art &amp; Design</a> (1 course)</li>"
        ));
        assert!(
            page.body
                .contains("<a href=\"/finals\">Final exam schedule</a>")
        );
    }

    #[test]
    fn a_department_page_lists_its_courses() {
        let courses = vec![
            (
                "15-112".to_owned(),
                "Fundamentals <of> Programming".to_owned(),
                Some(12.0),
                None,
            ),
            ("15-400".to_owned(), "Research".to_owned(), None, None),
        ];
        let page = department_meta("https://x", "CS", &courses);
        assert_eq!(
            page.title(),
            "Computer Science courses at Carnegie Mellon | CMU Courses"
        );
        assert_eq!(page.canonical.as_deref(), Some("/?dept=CS"));
        assert!(
            page.description
                .starts_with("Computer Science courses at Carnegie Mellon University")
        );
        assert!(
            page.body
                .contains("<p>2 courses at Carnegie Mellon University.</p>")
        );
        assert!(page.body.contains(
            "<li><a href=\"/course/15-112\">15-112 Fundamentals &lt;of&gt; Programming</a>, 12 units</li>"
        ));
        assert!(
            page.body
                .contains("15-400 Research</a>, variable units</li>")
        );
        assert_eq!(page.json_ld[0]["@type"], "ItemList");
        assert_eq!(page.json_ld[0]["numberOfItems"], 2);
        assert_eq!(
            page.json_ld[0]["itemListElement"][1]["url"],
            "https://x/course/15-400"
        );
        assert_eq!(page.json_ld[1]["@type"], "BreadcrumbList");
    }

    #[test]
    fn the_final_exam_page_is_a_table_of_the_terms_exams() {
        let exams: Vec<Exam> = serde_json::from_value(serde_json::json!([
            {"courseId": "15122", "section": "1", "title": "PRIN IMPER COMP", "date": "2026-12-13",
             "start": 1050, "end": 1230, "mode": "In Person", "location": "DH 2210", "instructors": []},
            {"courseId": "99000", "section": "A", "title": "OLD <COURSE>", "date": "2026-12-14",
             "start": null, "end": null, "mode": "Cancelled", "location": "Cancelled 12/1"},
        ]))
        .unwrap();
        let titles = HashMap::from([(
            "15122".to_owned(),
            (
                "15-122".to_owned(),
                "Principles of Imperative Computation".to_owned(),
            ),
        )]);
        let page = finals_meta(Some(("Fall 2026".into(), exams)), &titles).unwrap();
        assert_eq!(page.title(), "Final exam schedule | CMU Courses");
        assert_eq!(page.canonical.as_deref(), Some("/finals"));
        assert!(page.body.contains(
            "<h2>Fall 2026 final exams</h2><p>2 exams at Carnegie Mellon University.</p>"
        ));
        assert!(page.body.contains(
            "<tr><td><a href=\"/course/15-122\">15-122 Principles of Imperative Computation</a></td><td>1</td><td>Sun, Dec 13</td><td>5:30 PM to 8:30 PM</td><td>DH 2210</td></tr>"
        ));
        assert!(page.body.contains(
            "<tr><td>99000 OLD &lt;COURSE&gt;</td><td>A</td><td>Mon, Dec 14</td><td></td><td>Cancelled</td></tr>"
        ));

        // An earlier term's schedule is filed under the same address.
        let old = finals_meta(Some(("Spring 2026".into(), vec![])), &titles).unwrap();
        assert_eq!(old.canonical.as_deref(), Some("/finals"));
        assert!(old.body.contains("<h2>Spring 2026 final exams</h2>"));
        // Without any schedule the page still says what it is.
        assert!(
            finals_meta(None, &titles)
                .unwrap()
                .body
                .contains("<h1>Final exam schedule</h1>")
        );
    }

    #[test]
    fn sitemaps_escape_locations_and_date_courses_by_their_newest_term() {
        let xml = sitemap_xml(&[("https://x/?a=1&b=2".into(), Some("2026-10-24".into()))]);
        assert!(xml.contains("<loc>https://x/?a=1&amp;b=2</loc><lastmod>2026-10-24</lastmod>"));
        assert_eq!(
            build_date(Some("2026-10-24T12:00:00Z".into())).as_deref(),
            Some("2026-10-24")
        );
        assert_eq!(build_date(Some("yesterday".into())), None);
        assert!(looks_like_code("15-122") && !looks_like_code("Intro"));
        let dates = term_dates(Some(
            r#"{"terms":{"S27":{"generatedAt":"2026-12-10T02:29:05.476Z"},"F25":{"generatedAt":"soon"}}}"#.into(),
        ));
        assert_eq!(dates.get("S27").map(String::as_str), Some("2026-12-10"));
        assert!(!dates.contains_key("F25"));
        assert!(term_dates(Some("not json".into())).is_empty());
        assert!(term_dates(None).is_empty());
    }

    #[test]
    fn robots_txt_lets_crawlers_render_pages() {
        let robots = robots_txt("https://x");
        assert!(
            !robots.contains("Disallow: /api/\n"),
            "the catalog must stay fetchable"
        );
        assert!(robots.contains("Disallow: /auth/\n"));
        assert!(robots.contains("Disallow: /api/syllabi/\n"));
        assert!(robots.ends_with("Sitemap: https://x/sitemap.xml\n"));
    }

    /// The website's file of titles and descriptions: short enough to be shown whole in search results.
    #[test]
    fn shared_titles_and_descriptions_fit_search_results() {
        assert_eq!(TEXTS.site_name, SITE_NAME);
        assert!(TEXTS.home.title.len() <= 60, "{}", TEXTS.home.title);
        assert!(TEXTS.home.description.len() <= 160);
        for path in ["/schedules", "/plan", "/finals", "/requisites"] {
            let text = TEXTS
                .pages
                .get(path)
                .unwrap_or_else(|| panic!("{path} has no text"));
            assert!(
                format!("{} | {SITE_NAME}", text.title).len() <= 60,
                "{path}"
            );
            assert!((50..=160).contains(&text.description.len()), "{path}");
            assert!(tool_meta(path).is_some());
        }
        assert!(TEXTS.department.title.contains("{name}"));
        assert!(TEXTS.department.description.contains("{name}"));
        assert!(tool_meta("/nowhere").is_none());
    }

    /// The department names here are the website's.
    #[test]
    fn department_names_match_the_websites() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../sites/web/src/lib/core/departments.ts"
        );
        let source = std::fs::read_to_string(path).unwrap();
        let start = source.find("const NAMES").unwrap();
        let end = source[start..].find("};").unwrap() + start;
        let theirs: Vec<(String, String)> = source[start..end]
            .lines()
            .filter_map(|line| {
                let (code, name) = line.trim().split_once(": \"")?;
                Some((code.to_owned(), name.strip_suffix("\",")?.to_owned()))
            })
            .collect();
        let ours: Vec<(String, String)> = DEPARTMENTS
            .iter()
            .map(|(code, name)| ((*code).to_owned(), (*name).to_owned()))
            .collect();
        assert!(theirs.len() > 50);
        assert_eq!(ours, theirs);
        assert_eq!(department_name("CS"), "Computer Science");
        assert_eq!(department_name("ZZZ"), "ZZZ");
    }
}
