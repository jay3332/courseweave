// A degree plan drawn on a canvas, for "Save as image": the plan's name, programs and unit total, incoming credit,
// then each academic year's semesters side by side with their courses and units. Drawn directly, like a schedule's
// week (components/calendar/calendar-image.ts), so it doesn't depend on the page's width, layout or theme.
//
// The image is made to be passed around, so it leaves out what the page shows only to its owner or to CMU members:
// grades, FCE hours and requisite warnings.
import {
  canvasPng,
  fitText,
  IMAGE_COLORS as C,
  IMAGE_FONT as F,
  imageFontsReady,
} from "../../components/ui/canvas.ts";
import type { CatalogIndex } from "../../core/catalog-types.ts";
import type { PlanDerived } from "../../core/degree/hooks.ts";
import { academicYearLabel, planCoursePassFail, planCourseUnits } from "../../core/plan.ts";
import type { AuditResult } from "../../core/plan-types.ts";
import type { CourseInfo } from "../../core/record/hooks.ts";
import { codeOf } from "../../core/requisite-format.ts";
import { termLabel } from "../../core/requisites.ts";
import { gridRows } from "./grid.ts";

export interface PlanImageRow {
  /** "15-122", or "Transfer" or "Units" for credit without a course. */
  code: string;
  title: string;
  units: number;
  /** Counted pass/fail: marked "P/F". */
  passFail?: boolean;
  /** From the academic record: drawn quieter than a planned course. */
  recorded?: boolean;
  /** Incoming credit: "Exam", "Transfer", "Placement" or "Course". */
  kind?: string;
}

export interface PlanImageTerm {
  label: string;
  /** "Completed" or "In progress". */
  tag: string | null;
  units: number;
  /** A variable-unit course is counted at its minimum, so the total is "at least". */
  atLeast: boolean;
  rows: PlanImageRow[];
}

export interface PlanImageYear {
  /** "2026-27", with an en dash. */
  label: string;
  units: number;
  terms: PlanImageTerm[];
}

export interface PlanImageModel {
  title: string;
  /** The programs chosen, without what's checked alongside them (gen eds, concentrations). */
  programs: string[];
  /** "Fall 2026 to Spring 2030"; null for a plan without semesters. */
  span: string | null;
  totalUnits: number;
  incoming: { units: number; rows: PlanImageRow[] } | null;
  years: PlanImageYear[];
}

/** What the image reads of the plan page (PlanPageContext has all of it). */
export interface PlanImageInput {
  plan: { name: string; startTerm: string };
  derived: Pick<PlanDerived, "columns" | "incoming" | "unitsOf" | "totalUnits">;
  catalog: CatalogIndex | null;
  audit: AuditResult | null;
  lookup(courseId: string): Pick<CourseInfo, "code" | "title" | "units">;
}

const INCOMING_KIND = {
  exam: "Exam",
  transfer: "Transfer",
  waiver: "Placement",
  taken: "Course",
} as const;
const PHASE_TAG = { past: "Completed", current: "In progress", future: null } as const;

/** What the image shows, from what the plan page shows. Grades stay out of it. */
export function planImageModel(input: PlanImageInput): PlanImageModel {
  const { plan, derived, catalog, lookup } = input;
  const columns = derived.columns;
  const years = gridRows(plan.startTerm, columns)
    .years.map((year) => year.slots.flatMap((slot) => (slot.column === null ? [] : [slot.column])))
    .filter((terms) => terms.length > 0)
    .map(
      (terms): PlanImageYear => ({
        label: academicYearLabel(terms[0]?.term ?? ""),
        units: terms.reduce((n, column) => n + column.totals.units, 0),
        terms: terms.map((column) => ({
          label: termLabel(column.term),
          tag: PHASE_TAG[column.phase],
          units: column.totals.units,
          atLeast: column.totals.hasVariable,
          rows: [
            ...column.recorded.map((entry) => ({
              code: entry.courseId === null ? "Transfer" : codeOf(entry.courseId),
              title:
                entry.label ??
                (entry.courseId === null ? undefined : lookup(entry.courseId).title) ??
                "Not in the catalog",
              units: column.recordUnits.get(entry.id) ?? 0,
              recorded: true,
            })),
            ...column.planned.map((course) => ({
              code: codeOf(course.courseId),
              title: lookup(course.courseId).title ?? "Not in the catalog",
              units: planCourseUnits(course, derived.unitsOf),
              passFail: planCoursePassFail(course, catalog),
            })),
          ],
        })),
      }),
    );

  const credit = derived.incoming.map((entry): PlanImageRow => {
    const info = entry.courseId === null ? null : lookup(entry.courseId);
    return {
      code: info?.code ?? "Units",
      title: entry.label ?? info?.title ?? entry.institution ?? "General credit",
      units: entry.source === "waiver" ? 0 : (entry.units ?? info?.units ?? 0),
      kind: INCOMING_KIND[entry.source],
      recorded: true,
    };
  });

  const first = columns[0]?.term;
  const last = columns.at(-1)?.term;
  return {
    title: plan.name,
    programs: (input.audit?.programs ?? [])
      .filter((program) => program.attachedTo === undefined)
      .map((program) => program.programName ?? program.name),
    span:
      first === undefined || last === undefined
        ? null
        : first === last
          ? termLabel(first)
          : `${termLabel(first)} to ${termLabel(last)}`,
    totalUnits: derived.totalUnits,
    incoming:
      credit.length === 0
        ? null
        : { units: credit.reduce((n, row) => n + row.units, 0), rows: credit },
    years,
  };
}

// ---- Layout, in CSS pixels ----

const PAD = 32;
const CARD_W = 392;
const GAP = 16;
/** A card's side padding. */
const INSET = 16;
const HEAD_H = 44;
const BODY_PAD = 8;
const ROW_H = 26;
/** A year's heading, down to its cards. */
const YEAR_H = 32;
const YEAR_GAP = 24;
const TITLE_H = 30;
/** The line under the title: the programs and the plan's first and last semesters. */
const SECOND_H = 24;
const HEADER_GAP = 24;
/** The course code's column, with the gap after it. */
const CODE_W = 62;
/** The units column at a row's right end. */
const UNITS_W = 30;
/** Between the columns of incoming credit. */
const CREDIT_GAP = 24;
/** Most browsers draw canvases far larger; iOS Safari stops near 16.7 million pixels. */
const MAX_PIXELS = 16_000_000;

export interface PlanImageBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlanImageLayout {
  width: number;
  height: number;
  /** Semesters across: two, or three when a year has a summer. */
  cols: number;
  incoming: PlanImageBox | null;
  /** Each year's top (its heading) and its semesters' cards, as tall as the year's longest semester. */
  years: { y: number; cards: PlanImageBox[] }[];
}

/** Whether the header has a line under the title. */
function hasSecondLine(model: PlanImageModel): boolean {
  return model.programs.length > 0 || model.span !== null;
}

export function planImageLayout(model: PlanImageModel): PlanImageLayout {
  const cols = Math.max(2, ...model.years.map((year) => year.terms.length));
  const inner = cols * CARD_W + (cols - 1) * GAP;
  let y = PAD + TITLE_H + (hasSecondLine(model) ? SECOND_H : 0) + HEADER_GAP;

  let incoming: PlanImageBox | null = null;
  if (model.incoming !== null) {
    const lines = Math.ceil(model.incoming.rows.length / cols);
    incoming = { x: PAD, y, w: inner, h: HEAD_H + BODY_PAD * 2 + lines * ROW_H };
    y += incoming.h + YEAR_GAP;
  }

  const years = model.years.map((year) => {
    // An empty semester still has one line, "No courses yet".
    const lines = Math.max(1, ...year.terms.map((term) => term.rows.length));
    const h = HEAD_H + BODY_PAD * 2 + lines * ROW_H;
    const top = y;
    y += YEAR_H + h + YEAR_GAP;
    return {
      y: top,
      cards: year.terms.map((_, i) => ({
        x: PAD + i * (CARD_W + GAP),
        y: top + YEAR_H,
        w: CARD_W,
        h,
      })),
    };
  });

  const drawn = incoming !== null || years.length > 0;
  return {
    width: PAD * 2 + inner,
    height: y - (drawn ? YEAR_GAP : HEADER_GAP) + PAD,
    cols,
    incoming,
    years,
  };
}

/** Device pixels per CSS pixel: 2 for a sharp image, less for a plan too large to draw at that. */
export function planImageScale(width: number, height: number): number {
  return Math.min(2, Math.sqrt(MAX_PIXELS / (width * height)));
}

// ---- Drawing ----

/** Units as the page prints them, without a sum's floating-point tail. */
function fmt(units: number): string {
  return String(Math.round(units * 100) / 100);
}

function drawCard(ctx: CanvasRenderingContext2D, box: PlanImageBox): void {
  ctx.beginPath();
  ctx.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 10);
  ctx.fillStyle = C.surface;
  ctx.fill();
  ctx.strokeStyle = C.pressed;
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** A card's heading: its name, a tag after it, and its units at the right, over a rule. */
function drawCardHead(
  ctx: CanvasRenderingContext2D,
  box: PlanImageBox,
  head: { label: string; tag: string | null; units: string },
): void {
  const base = box.y + 28;
  const right = box.x + box.w - INSET;
  ctx.textAlign = "right";
  ctx.font = `400 12px ${F}`;
  ctx.fillStyle = C.muted;
  ctx.fillText("units", right, base);
  const word = ctx.measureText("units").width;
  ctx.font = `600 16px ${F}`;
  ctx.fillStyle = C.strong;
  ctx.fillText(head.units, right - word - 4, base);
  const unitsLeft = right - word - 4 - ctx.measureText(head.units).width;

  ctx.textAlign = "left";
  ctx.font = `600 15px ${F}`;
  const left = box.x + INSET;
  const label = fitText(ctx, head.label, unitsLeft - left - 12);
  ctx.fillText(label, left, base);
  if (head.tag !== null) {
    const x = left + ctx.measureText(label).width + 8;
    ctx.font = `500 11px ${F}`;
    const w = ctx.measureText(head.tag).width + 16;
    if (x + w <= unitsLeft - 12) {
      ctx.beginPath();
      ctx.roundRect(x, base - 15, w, 20, 10);
      ctx.fillStyle = C.paper;
      ctx.fill();
      ctx.fillStyle = C.ink;
      ctx.fillText(head.tag, x + 8, base - 1);
    }
  }
  ctx.fillStyle = C.line;
  ctx.fillRect(box.x + 1, box.y + HEAD_H, box.w - 2, 1);
}

/** One course: code, title cut to fit, then "P/F" or the credit's kind, and units at the right. */
function drawRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  top: number,
  w: number,
  row: PlanImageRow,
): void {
  const base = top + 17;
  const quiet = row.recorded === true;
  ctx.textAlign = "right";
  ctx.font = `500 12px ${F}`;
  ctx.fillStyle = quiet ? C.muted : C.ink;
  ctx.fillText(fmt(row.units), x + w, base);
  let end = x + w - UNITS_W;
  if (row.kind !== undefined) {
    ctx.font = `400 11px ${F}`;
    ctx.fillStyle = C.muted;
    ctx.fillText(row.kind, end, base);
    end -= ctx.measureText(row.kind).width + 8;
  }
  if (row.passFail === true) {
    ctx.beginPath();
    ctx.roundRect(end - 26, base - 12, 26, 16, 4);
    ctx.fillStyle = C.line;
    ctx.fill();
    ctx.textAlign = "center";
    ctx.font = `600 10px ${F}`;
    ctx.fillStyle = C.ink;
    ctx.fillText("P/F", end - 13, base - 0.5);
    end -= 34;
  }
  ctx.textAlign = "left";
  ctx.font = `600 13px ${F}`;
  ctx.fillStyle = quiet ? C.ink : C.strong;
  ctx.fillText(row.code, x, base);
  ctx.font = `400 13px ${F}`;
  ctx.fillStyle = quiet ? C.muted : C.ink;
  ctx.fillText(fitText(ctx, row.title, end - (x + CODE_W) - 8), x + CODE_W, base);
}

function drawHeader(ctx: CanvasRenderingContext2D, model: PlanImageModel, width: number): void {
  const inner = width - PAD * 2;
  const base = PAD + 22;
  ctx.textAlign = "right";
  ctx.font = `500 14px ${F}`;
  ctx.fillStyle = C.ink;
  const total = `${fmt(model.totalUnits)} units`;
  ctx.fillText(total, width - PAD, base);
  const totalW = ctx.measureText(total).width;
  ctx.textAlign = "left";
  ctx.font = `600 22px ${F}`;
  ctx.fillStyle = C.strong;
  ctx.fillText(fitText(ctx, model.title, inner - totalW - 24), PAD, base);

  if (!hasSecondLine(model)) return;
  // The programs under the title with the semesters at the right; without programs, the semesters under the title.
  const programs = model.programs.join(", ");
  const second = PAD + TITLE_H + 17;
  ctx.font = `400 14px ${F}`;
  ctx.fillStyle = C.muted;
  let room = inner;
  if (programs !== "" && model.span !== null) {
    ctx.textAlign = "right";
    ctx.fillText(model.span, width - PAD, second);
    room -= ctx.measureText(model.span).width + 24;
    ctx.textAlign = "left";
  }
  ctx.fillText(fitText(ctx, programs === "" ? (model.span ?? "") : programs, room), PAD, second);
}

/** Draws the plan. */
export function drawPlan(model: PlanImageModel): HTMLCanvasElement {
  const layout = planImageLayout(model);
  const { width, height, cols } = layout;
  const scale = planImageScale(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (ctx === null) return canvas;
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "alphabetic";
  drawHeader(ctx, model, width);

  if (model.incoming !== null && layout.incoming !== null) {
    const box = layout.incoming;
    drawCard(ctx, box);
    drawCardHead(ctx, box, {
      label: "Incoming credit",
      tag: null,
      units: fmt(model.incoming.units),
    });
    const colW = (box.w - INSET * 2 - (cols - 1) * CREDIT_GAP) / cols;
    model.incoming.rows.forEach((row, i) => {
      const x = box.x + INSET + (i % cols) * (colW + CREDIT_GAP);
      drawRow(ctx, x, box.y + HEAD_H + BODY_PAD + Math.floor(i / cols) * ROW_H, colW, row);
    });
  }

  model.years.forEach((year, i) => {
    const at = layout.years[i];
    if (at === undefined) return;
    const base = at.y + 20;
    ctx.textAlign = "left";
    ctx.font = `600 16px ${F}`;
    ctx.fillStyle = C.strong;
    ctx.fillText(year.label, PAD, base);
    const labelW = ctx.measureText(year.label).width;
    ctx.font = `400 12px ${F}`;
    ctx.fillStyle = C.muted;
    ctx.fillText(`${fmt(year.units)} units`, PAD + labelW + 10, base);

    year.terms.forEach((term, j) => {
      const box = at.cards[j];
      if (box === undefined) return;
      drawCard(ctx, box);
      drawCardHead(ctx, box, {
        label: term.label,
        tag: term.tag,
        units: `${fmt(term.units)}${term.atLeast ? "+" : ""}`,
      });
      const top = box.y + HEAD_H + BODY_PAD;
      if (term.rows.length === 0) {
        ctx.textAlign = "left";
        ctx.font = `400 13px ${F}`;
        ctx.fillStyle = C.muted;
        ctx.fillText("No courses yet", box.x + INSET, top + 17);
      }
      term.rows.forEach((row, k) => {
        drawRow(ctx, box.x + INSET, top + k * ROW_H, box.w - INSET * 2, row);
      });
    });
  });
  return canvas;
}

/** The plan as a PNG file. */
export async function planPng(model: PlanImageModel): Promise<Blob> {
  await imageFontsReady([400, 500, 600]);
  return canvasPng(drawPlan(model));
}
