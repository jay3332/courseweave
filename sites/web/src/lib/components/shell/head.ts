// The document's canonical link and description, kept right as the student moves between pages. The web API writes
// both into the page it serves (crates/courses-web-api/src/seo.rs), which is what a crawler reads; this follows the
// app's own navigation, so a link shared from the browser, which often takes the canonical address, is the page
// that's open.
import { canonicalPath, pageDescription } from "$lib/core/seo";

function descriptionTag(): HTMLMetaElement {
  let meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (meta === null) {
    meta = document.createElement("meta");
    meta.name = "description";
    document.head.append(meta);
  }
  return meta;
}

/**
 * Whether the description is the server's for the page at `path` (it marks the tag with the page's address), in
 * which case it stays as written.
 */
function fromServer(meta: HTMLMetaElement, path: string | null): boolean {
  return meta.dataset.for === (path ?? "");
}

/** Sets the description, unless the server already wrote this page's. */
export function setDescription(text: string, path: string | null): void {
  const meta = descriptionTag();
  if (fromServer(meta, path)) return;
  delete meta.dataset.for;
  meta.content = text;
}

/** Points the canonical link at the page's one address, or removes it on a page kept out of search engines. */
export function syncHead(url: URL): void {
  const path = canonicalPath(url.pathname, url.searchParams);
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (path === null) link?.remove();
  else {
    if (link === null) {
      link = document.createElement("link");
      link.rel = "canonical";
      document.head.append(link);
    }
    link.href = `${url.origin}${path}`;
  }
  // A course's page writes its own description once the course has loaded (CourseHead.svelte).
  const description = pageDescription(url.pathname, url.searchParams);
  if (description !== null) setDescription(description, path);
}

/** Removes the server's plain copy of the page, which is for readers that don't run the app. */
export function removeStaticContent(): void {
  document.getElementById("static-content")?.remove();
}
