#!/bin/sh
# Copies what the server's refresh (deploy/refresh.sh) builds the catalog from: data/ and the scraper's output, minus
# the syllabus files, the degree-program exports and the scraping account's own enrollment state
# (deploy/stage_inputs.py). Run it after a signed-in scrape of Stellic sections so the server rebuilds from it.
# data/campus (scripts/build_campus_indoor.py) goes along when it has been built; without it the server keeps the
# campus documents of the catalog it replaces.
#   EXPORTED_ROOT=path/to/exported deploy/sync-inputs.sh
set -eu
export COPYFILE_DISABLE=1
root=$(cd "$(dirname "$0")/.." && pwd)
host=${DEPLOY_HOST:-adapt}
exported=${EXPORTED_ROOT:-$root/exported}
[ -d "$exported/soc" ] || { echo "No Schedule of Classes captures in $exported; set EXPORTED_ROOT." >&2; exit 1; }

ssh "$host" 'rm -rf ~/courses/inputs.new && mkdir -p ~/courses/inputs.new/exported ~/courses/inputs.new/data'
campus=
[ -f "$root/data/campus/indoor.json" ] && campus=campus
# shellcheck disable=SC2086 # $campus is one word or none
tar --no-xattrs -C "$root/data" -czf - terms.json fces.csv finals $campus \
  | ssh "$host" 'tar -C ~/courses/inputs.new/data -xzf -'
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
python3 "$root/deploy/stage_inputs.py" "$exported" "$stage"
tar --no-xattrs -C "$stage" -czf - . | ssh "$host" 'tar -C ~/courses/inputs.new/exported -xzf -'
ssh "$host" 'set -e
cd ~/courses
rm -rf inputs.old; [ -d inputs ] && mv inputs inputs.old; mv inputs.new inputs; rm -rf inputs.old
du -sh inputs'
