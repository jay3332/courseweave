#!/usr/bin/env python3
"""Stages the scraper's output for the server: everything the catalog builder reads except the syllabus files and the
degree-program exports (the server carries those documents over, `courses-index build --carry-from`), with the
per-student state Stellic adds to section lists (what the scraping account is enrolled in, plans or may register for)
removed. The builder never reads those fields.

    stage_inputs.py <exported root> <destination>
"""
import json
import os
import re
import shutil
import sys

SECTION = (
    "enrolled", "in_plan", "selected", "wait_list_position", "allow_drop", "allow_register",
    "is_eligible_for_drop", "is_eligible_for_swap", "show_warning", "pccs_id", "enrollment_level",
    "support_permission_number",
)
COURSE = ("flags", "is_registered", "registration_status", "id", "year", "semester", "start_usem")
SECTIONS_FILE = re.compile(r"^ly\d+_sm\d+\.json$")


def scrub(path, dest):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    for entry in data.get("data_list") or []:
        entry.pop("current", None)
        course = entry.get("course")
        if isinstance(course, dict):
            for field in COURSE:
                course.pop(field, None)
        for group in entry.get("section_groups") or []:
            for section in group.get("sections") or []:
                for field in SECTION:
                    section.pop(field, None)
    with open(dest, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))


def main():
    source, dest = sys.argv[1], sys.argv[2]
    scrubbed = copied = 0
    for directory, subdirs, files in os.walk(source):
        relative = os.path.relpath(directory, source)
        if relative == ".":
            subdirs[:] = [d for d in subdirs if d != "syllabi"]
        elif os.sep not in relative:
            # <account>/programs
            subdirs[:] = [d for d in subdirs if d != "programs"]
        os.makedirs(os.path.join(dest, relative), exist_ok=True)
        for name in files:
            if name == ".DS_Store":
                continue
            src, out = os.path.join(directory, name), os.path.join(dest, relative, name)
            if SECTIONS_FILE.match(name):
                scrub(src, out)
                scrubbed += 1
            else:
                shutil.copyfile(src, out)
                copied += 1
    print(f"staged {scrubbed} section lists (scrubbed) and {copied} other files")


if __name__ == "__main__":
    main()
