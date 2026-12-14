// The catalog documents `GET /api/catalog/<name>` serves (decision 16; docs/src/courseweave.md, "Catalog documents"),
// in Courseweave's formats. "Member" documents need a signed-in CMU user; public versions of `term/<id>` and
// `finals/<id>` leave out instructors and rooms.
import type { FloorData, IndoorData } from "../core/campus/indoor.ts";
import type { CatalogDetails, CatalogIndex } from "../core/catalog-types.ts";
import type { ProgramVersion } from "../core/degree-types.ts";
import type { FceCoursesFile, FceInstructorsFile, FceSummaryFile } from "../core/fce.ts";
import type { ProgramsIndex } from "../core/plan-types.ts";
import type { SyllabiChunk } from "../core/syllabus-files.ts";
import type { OfferingsData, TeachingData, TermData, TermIndexEntry } from "../core/types.ts";

/** The `build` document: what the catalog was built from. */
export interface BuildInfo {
  [key: string]: unknown;
}

/** One exam in the registrar's final exam schedule (`finals/<termId>`). */
export interface RegistrarFinal {
  courseId: string;
  section: string;
  title: string;
  /** YYYY-MM-DD. */
  date: string;
  /** Minutes after midnight in Pittsburgh. */
  start: number;
  end: number;
  mode: string;
  location: string;
  /** Empty in the public version. */
  instructors: string[];
}

/** The instructor list for a semester or all of them (`instructors/<termId>`, `instructors/all`; decision 43). */
export interface InstructorListFile {
  /** Course titles, for search. */
  titles: Record<string, string>;
  /** In the order slugs are given out. */
  instructors: {
    name: string;
    depts: string[];
    courses: string[];
    sections: number;
    /** Section topic titles, by course (semesters only). */
    topics?: Record<string, string[]>;
    /** Built semesters they teach in, newest first (all semesters only). */
    terms?: string[];
    /** Left out when no FCE record matches the name. */
    fce?: { rating: number | null; courses: string[] };
  }[];
}

/**
 * A `catalog/details/<NN>` chunk without the registrar's placeholder description ("No course description
 * provided."), so every page words a missing description alike.
 */
export function withoutPlaceholders(
  chunk: Record<string, CatalogDetails>,
): Record<string, CatalogDetails> {
  const out: Record<string, CatalogDetails> = {};
  for (const [id, details] of Object.entries(chunk)) {
    if (/^no course description provided\.?$/iu.test(details.description?.trim() ?? "")) {
      const { description: _placeholder, ...rest } = details;
      out[id] = rest;
    } else out[id] = details;
  }
  return out;
}

/** Course-number prefix of a course id: "15" for "15122". Large documents are split by it. */
export function prefixOf(courseId: string): string {
  return courseId.slice(0, 2);
}

/** Document names, as `GET /api/catalog/<name>` takes them. */
export const docs = {
  build: "build",
  terms: "terms",
  term: (id: string) => `term/${id}`,
  offerings: "offerings",
  catalogIndex: "catalog/index",
  catalogDetails: (prefix: string) => `catalog/details/${prefix}`,
  teaching: "teaching",
  fceSummary: "fce/summary",
  fceCoursesIndex: "fce/courses/index",
  fceCourses: (prefix: string) => `fce/courses/${prefix}`,
  fceInstructors: "fce/instructors",
  /** The instructor list for a semester, or "all" (decision 43). */
  instructorList: (scope: string) => `instructors/${scope}`,
  programsIndex: "programs/index",
  program: (auditId: number) => `programs/${auditId}`,
  syllabi: (prefix: string) => `syllabi/${prefix}`,
  finals: (termId: string) => `finals/${termId}`,
  /** Rooms and the walking graph through buildings (docs/src/features/campus.md). */
  campusIndoor: "campus/indoor",
  /** One floor's plan, by its code ("GHC-4"). */
  campusFloor: (floor: string) => `campus/floor/${floor}`,
} as const;

/** Documents that only signed-in members can load (signed out they answer 401). */
export function isMemberOnly(name: string): boolean {
  return /^(?:teaching|fce\/.*|instructors\/.*|programs\/.*|syllabi\/.*|campus\/.*)$/u.test(name);
}

/** What each document parses to. */
export interface DocumentTypes {
  build: BuildInfo;
  terms: TermIndexEntry[];
  term: TermData;
  offerings: OfferingsData;
  catalogIndex: CatalogIndex;
  catalogDetails: Record<string, CatalogDetails>;
  teaching: TeachingData;
  fceSummary: FceSummaryFile;
  fceCoursesIndex: string[];
  fceCourses: FceCoursesFile;
  fceInstructors: FceInstructorsFile;
  instructorList: InstructorListFile;
  programsIndex: ProgramsIndex;
  program: ProgramVersion;
  syllabi: SyllabiChunk;
  finals: RegistrarFinal[];
  campusIndoor: IndoorData;
  campusFloor: FloorData;
}
