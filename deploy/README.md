# Personal instance: courses.jay3332.tech

This is Courseweave: the `main` branch of the Courseweave repository, the official CMU Courses (ScottyLabs', from the
`courseweave` branch of <https://git.cmu.dev/scottylabs/courses>) with what this personal instance needs on top.
ScottyLabs-specific deployment (Kennel, Keycloak) stays official-only; changes that aren't specific to this instance go
to the official repository first and are merged in with `git fetch scottylabs && git merge scottylabs/courseweave`. The
original Courseweave, a Cloudflare Worker, is the `legacy` branch, served at <https://legacy.courseweave.jay3332.tech>.

## What differs from upstream

- Sign-in uses Google (`OIDC_ISSUER`), with the same OAuth client as Courseweave; the server admits verified CMU
  emails only. The session keeps the verified member, since Google's ID tokens expire after an hour.
- Syllabi come from Courseweave's R2 bucket through R2's S3 API, at the bucket's root (`SYLLABI_PREFIX=`).
- The server listens on `127.0.0.1` (`HOST`), reached only through the Cloudflare Tunnel.
- The footer says it's an unofficial instance and links this repository.
- Accounts carried over from Courseweave wait under their email until that member first signs in (below).

## How it runs

On the server (`ssh adapt`), everything lives in `~/courses`, run by a systemd user service:

| Path | What |
| --- | --- |
| `bin/courses-web-api` | The web API, built for x86-64 Linux |
| `site/` | The built website, served by the API |
| `catalog/catalog.sqlite` | The catalog, built with `courses-index build` |
| `bin/courses-scraper`, `bin/courses-index` | The scraper and the catalog builder, for the server's own refresh |
| `inputs/` | What the refresh builds from: `data/` and the scraper's output without syllabus files and program exports |
| `refresh.sh` | Re-reads the Schedule of Classes and rebuilds the catalog (`courses-refresh.timer`) |
| `data/users.sqlite` | Accounts, schedules, plans, sessions |
| `backups/` | Nightly copies of `data/users.sqlite`, the latest 14 (`courses-backup.timer`) |
| `courses.env` | Settings (from this folder) |
| `secrets.env` | Secrets, only on the server (`chmod 600`) |

The API listens on `127.0.0.1:8130`; the Cloudflare Tunnel publishes it as `https://courses.jay3332.tech`.

## Deploying

```sh
deploy/build.sh                                   # needs Docker and Deno
CATALOG=path/to/catalog.sqlite deploy/deploy.sh   # copies, then restarts the service
```

Logs: `ssh adapt journalctl --user -u courses -f`.

## Refreshing the data

The catalog has three kinds of input, refreshed differently:

| Input | Source | Needs | How |
| --- | --- | --- | --- |
| Courses, sections, times, reservations | The public Schedule of Classes | Nothing | The server does it itself, below |
| Final exams and their rooms | The registrar's schedule PDFs | Nothing | The server does it itself; `courses-scraper --mode finals` updates `data/finals/` in a checkout |
| Instructors, rooms, programs | Stellic | A signed-in CMU session | A signed-in scrape on your machine (`courses-scraper --mode courses` or `programs`), into the directories `data/terms.json` names |
| Syllabi | Canvas's Syllabus Registry | A Canvas API token (`CANVAS_TOKEN`) | `courses-scraper --mode syllabi --incremental` on your machine, then upload the new files to the bucket |

The server refreshes the first two kinds without anyone signed in. `refresh.sh` captures the Schedule of Classes and
downloads the final exam schedules into `inputs/`, rebuilds the catalog, keeps the old one if the new one came out
much smaller, and restarts the service.
It runs from `courses-refresh.timer`, Mondays and Thursdays before 7 am Eastern, once you turn the timer on:

```sh
EXPORTED_ROOT=path/to/exported deploy/sync-inputs.sh       # copy the inputs over (again after every signed-in scrape)
ssh adapt systemctl --user enable --now courses-refresh.timer
ssh adapt systemctl --user start courses-refresh.service   # or run one now
ssh adapt journalctl --user -u courses-refresh -n 50
```

`sync-inputs.sh` leaves out the syllabus files and the degree-program exports (the server carries those documents
over from the catalog it replaces, `courses-index build --carry-from`, which also keeps the build near 500 MB of
memory instead of 1.6 GB) and strips the scraping account's own enrollment state from Stellic's section lists
(`stage_inputs.py`). After a signed-in scrape, build and deploy the catalog as above and run `sync-inputs.sh`, or
the next refresh rebuilds from the older Stellic data.
