# 47. Serve every page with its own head tags, status and plain copy

Date: 2026-12-13

## Status

Accepted. Amends [decision 25](0025-render-course-head-tags-on-the-server.md).

## Context

Decision 25 gave course pages their own head tags. Everything else a crawler could ask for was still the bare
`index.html`:

- `robots.txt` kept crawlers out of `/api/`. A crawler that runs the app (Google's does) needs the catalog documents
  under `/api/catalog/` to see a page as visitors do, so what it rendered was a page that failed to load.
- Every address answered 200: a course that doesn't exist, a mistyped path, `/course/15122` and `/course/15-122/`
  beside `/course/15-122`. Search engines call the first two soft 404s and the rest duplicates.
- The home page had no canonical link, a relative `og:image` and a schema.org address of `/`, and its title was the
  semester's name. The schedule planner, the degree planner and the final exam schedule were closed to crawlers.
- A course page's summary was in `<noscript>`, which crawlers that run scripts treat as text they don't show, and
  which many HTML readers drop. Course pages linked to nothing, so the sitemap was the only way to find them.
- The sitemap had no dates: it read a catalog value the builder never writes.

## Decision

- With `STATIC_DIR`, the web API serves each of the app's pages itself (`app::pages`, `seo.rs`): `index.html` with
  the page's title, description, canonical link, Open Graph tags (the image at its full address) and schema.org data,
  and a plain copy of what the page shows at the top of `<body>`, in `<div id="static-content">`.
  - **Courses**: as before, plus the department, corequisites, the newest term's sections with their times, the
    courses that list it as a prerequisite, and links (the department, each requisite that has a page, the tools).
    Schema.org `Course` and `BreadcrumbList`.
  - **The home page** (`/`): the site's title and description, `WebSite` data with the site's name, the tools and
    every department with a link. Sorting, searching and filtering are still the home page, filed under `/`.
  - **A department** (`/?dept=CS`, the course list narrowed to one department with no search): its courses, each
    linked, with an `ItemList`. With the home page's list this makes every course two links from the home page.
  - **The tools** (`/schedules`, `/plan`, `/requisites`) and **the final exam schedule** (`/finals`, and
    `/schedules?finals=1` where the app shows it): the newest term's exams as a table from the public `finals/<term>`
    document, each course linked.
  - **Pages that are someone's own or need a sign-in** (`/profile`, `/instructors`, `/invite/...`,
    `/schedules/shared/...`, `/requisites/{code}`, `/dev/ui`): a name and description for link previews, no canonical
    link, and `X-Robots-Tag: noindex`.
- The plain copy is ordinary HTML, not `<noscript>`. `app.html` hides it from the first paint wherever scripts run
  (an inline script marks `<html class="js">`), and the app removes it when it starts, so visitors never see it and a
  crawler that doesn't run scripts reads the page's real content.
- Status follows the address: 404 with the app's page (which says "page not found") for a path that is no file and no
  page, and for a course the catalog doesn't have; 301 to the address without a trailing slash, from `/course/15122`
  to `/course/15-122`, and from `/index.html` to `/`. A test walks `sites/web/src/routes` and fails when a route
  there isn't served here.
- `robots.txt` closes only `/auth/` and `/api/syllabi/`. The API answers every request with `X-Robots-Tag: noindex`
  instead, so crawlers can fetch what a page needs without filing JSON as pages.
- The sitemap lists the home page, the tools, each department and every course worth a page. A course's `lastmod` is
  when the newest term offering it was last built (the catalog's `inputs`), which is when its page last changed.
- Titles and descriptions the website shows too are in `sites/web/src/lib/core/seo.json`, which the API reads at
  compile time and the website imports (`core/seo.ts`). The website sets the same titles, and keeps the canonical
  link and description right as the student moves between pages (`components/shell/head.ts`); the server marks its
  description with the page's address (`data-for`) so the website leaves a course's as served.
- Department names are in both `seo.rs` and `core/departments.ts`; a test keeps them alike.

## Consequences

- A crawler gets each page's content, links and status without running the app, and can run it when it does
- A route added to the website must be added to `app::pages`, or it answers 404 (the app still shows it); the test
  catches it
- The API's build reads a file from the website's source tree
- The home page, a department and the final exam schedule each cost a catalog query for every request, and the exam
  table is about 100 kB of HTML
- A course's plain copy names its sections' times but never instructors or rooms, which are member data; exam rooms
  are in the public document already
