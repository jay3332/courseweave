// Final exams moved into a dialog on the schedules page; /finals links (with their semester) open it there. Without
// a semester it opens the newest one that has an exam schedule, which is what someone looking for "the final exam
// schedule" means, and what the web API's plain copy of this page lists (crates/courses-web-api/src/seo.rs).
import { redirect } from "@sveltejs/kit";
import { finalsPath } from "$lib/core/routes";
import { catalog } from "$lib/data";
import type { PageLoad } from "./$types";

/** How many of the newest semesters to try: the newest one's exams aren't scheduled until it's under way. */
const NEWEST = 4;

async function newestWithFinals(): Promise<string | null> {
  try {
    const terms = await catalog.terms();
    for (const term of terms.slice(0, NEWEST)) {
      // oxlint-disable-next-line no-await-in-loop -- newest first, stopping at the first that has a schedule
      if ((await catalog.finals(term.id)) !== null) return term.id;
    }
  } catch {
    // Without the catalog, the schedules page opens on its usual semester.
  }
  return null;
}

export const load: PageLoad = async ({ url }) => {
  const term = url.searchParams.get("term") ?? (await newestWithFinals());
  redirect(307, finalsPath(term));
};
