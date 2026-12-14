#!/bin/sh
# Runs on the server (courses-refresh.timer): re-reads CMU's public Schedule of Classes and the registrar's final
# exam schedules, rebuilds the catalog from them and the inputs deploy/sync-inputs.sh copied over, and swaps the new
# catalog in. No credentials are involved, so
# instructors and rooms (Stellic) and syllabi (Canvas) stay as of the last sync; those need a signed-in refresh.
set -eu
cd "$HOME/courses"
[ -d inputs/exported/soc ] || { echo "No inputs yet: run deploy/sync-inputs.sh from a checkout first." >&2; exit 1; }

# Every term the registrar lists. Past terms are read once; reservations are re-read a slice at a time.
EXPORT_ROOT=inputs/exported bin/courses-scraper --mode soc --soc-catalog

# The registrar's final exam schedules, which gain rooms and changes through the term. A schedule the builder could
# not read is not kept, so this never blocks the rest of the refresh.
bin/courses-scraper --mode finals --finals-dir inputs/data/finals \
  || echo "The final exam schedules were not refreshed; building with the stored ones." >&2

# The syllabus files and the degree-program exports aren't on the server (the first are large, the second take about
# a gigabyte of memory to parse), so their documents are carried over from the catalog being replaced. So are the
# indoor campus documents when inputs/data/campus isn't there. One thread keeps the rest of the build near 500 MB.
rm -f catalog/catalog.sqlite.new
RAYON_NUM_THREADS=1 bin/courses-index build --exported inputs/exported --data inputs/data \
  --output catalog/catalog.sqlite.new --carry-from catalog/catalog.sqlite

# A capture of a broken or half-served page would shrink the catalog: keep the old one and fail loudly instead.
old=$(stat -c %s catalog/catalog.sqlite)
new=$(stat -c %s catalog/catalog.sqlite.new)
if [ "$new" -lt $((old * 9 / 10)) ]; then
  echo "The new catalog is $new bytes against $old; keeping the old one." >&2
  exit 1
fi
mv catalog/catalog.sqlite.new catalog/catalog.sqlite
systemctl --user restart courses.service
echo "Catalog refreshed: $new bytes"
