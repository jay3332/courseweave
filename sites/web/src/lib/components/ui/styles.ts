// Class lists shared by several components, kept in one place so the pill and
// field styles stay identical everywhere.

/** A toggle's look without its size: the border, the text and the pressed fill. */
const toggleLook =
  "inline-flex min-w-0 items-center justify-center rounded-full border border-line-strong text-label-md text-ink transition-colors hover:bg-hover aria-pressed:bg-line aria-pressed:text-strong disabled:opacity-50";

/** Toggle pill used by RangeSlider presets and ToggleChips (Figma "6 Units"). */
/** A toggle pill: a 40px tap target on touch layouts, the Figma's 34px from lg. */
export const togglePill = `${toggleLook} h-10 px-2 lg:h-[34px]`;

/**
 * A toggle pill that takes an equal share of its row, for several short choices side by side such as the weekdays
 * (DayToggles): the pill's heights, with less padding so a three-letter name fits a narrow share.
 */
export const toggleShare = `${toggleLook} h-10 flex-1 basis-0 px-1 lg:h-[34px]`;

/**
 * A course code that links to its course from a table or a list: the code's tabular figures in the strong text color,
 * as course cards and rows show it, rather than the link blue of a table's other links. Underlined on hover, as the
 * site's other strong-colored links are; the focus ring is the global one.
 */
export const codeLink = "tabular font-semibold whitespace-nowrap text-strong hover:underline";

/** Bordered form field (Figma "Text field"): selects, comboboxes, text inputs. */
export const fieldBox =
  "focus-field h-10 w-full rounded-field border border-line-strong bg-surface text-body-2 text-ink placeholder:text-muted hover:border-muted disabled:border-line disabled:text-faint";

/** Floating panel surface for popovers, menus and dropdown lists. */
export const panelSurface = "rounded-[8px] border border-line bg-surface text-ink shadow-popover";

/** One row in a dropdown list: 40px tall for touch below lg. */
export const listRow =
  "flex w-full cursor-pointer items-center gap-3 px-3.5 py-1.5 max-lg:min-h-10 text-left text-body-2 text-ink outline-none data-[active=true]:bg-paper aria-disabled:cursor-not-allowed aria-disabled:text-faint";
