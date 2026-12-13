# 19. Parse the registrar's final exam schedule

Date: 2026-10-24

## Status

Accepted; amended 2026-12-12: the scraper downloads the PDFs, and the text extractor reads pages printed turned a
quarter.

## Context

CMU Courses checks a student's schedule against final exams ([decision 14](0014-bring-courseweave-features-into-cmu-courses.md)).
The registrar publishes each term's final exam schedule as a PDF printed from a spreadsheet, usually by the sixth
week of classes, with separate PDFs for early minis. There is no other machine-readable source. Students can already
import their own exams from an SIO calendar, but that only covers their own courses.

## Decision

- The PDFs are committed as `data/finals/<term>.pdf`, plus `data/finals/<term>-<part>.pdf` for separately published
  parts such as a mini's exams. They are public documents.
- `courses-index build` extracts their text with the `pdf-extract` crate, marking cell boundaries by the gaps
  between glyphs, and finds each row by its date, time range and delivery mode. It writes `finals/<term>`: a list of
  `{ courseId, section, title, date, start, end, mode, location, instructors }`, sorted, with dates as `YYYY-MM-DD`
  and times as minutes after midnight in Pittsburgh.
- The build fails rather than publish a partial schedule: every time range in the text must belong to a parsed row,
  and every printed weekday must match its date.
- The public version leaves out instructors. Rooms stay, since the registrar publishes them.
- `courses-scraper --mode finals` downloads the schedules the registrar's exams page links into `data/finals/`. The
  links name the season and the part but no year, and the dates inside often print none either, so the year is the
  one whose calendar fits the printed weekdays. It replaces a stored PDF only with one the parser reads, and not with
  one that lost most of its exams. The instance's server runs it with each refresh; in a checkout, run it and commit
  what changed.
- The registrar replaces a schedule in place through the term: rooms are assigned late, and by then an exam is
  cancelled in its room cell (`CANCELED 21oct2026`) with its delivery mode left alone. Such a row's mode is
  `Cancelled`. The later copies are printed through a PostScript driver with the page turned a quarter, so the
  extractor measures each glyph along its own text direction instead of assuming upright text.

## Consequences

- Adding a term's schedule, or an updated one, is committing its PDF and rebuilding
- A change to the registrar's layout fails the build instead of dropping rows silently, and needs a parser change
- The registrar's titles are its own abbreviations; the website can show the catalog's title instead
- Exams published after the PDF, or changed after it, aren't reflected until the next download: within days on the
  instance, and in the repository when someone commits the new PDF
