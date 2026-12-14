<script lang="ts">
  import { page } from "$app/state";
  import { setDescription } from "$lib/components/shell/head";
  import Title from "$lib/components/shell/Title.svelte";
  import { canonicalPath } from "$lib/core/seo";

  let {
    code,
    title,
    description,
  }: {
    code: string;
    title?: string;
    /** The catalog description; trimmed for the meta tag. */
    description?: string;
  } = $props();

  const LIMIT = 160;
  const summary = $derived.by(() => {
    const text = (description ?? "").replaceAll(/\s+/gu, " ").trim();
    if (text.length <= LIMIT) return text;
    const cut = text.slice(0, LIMIT - 1);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LIMIT - 20))}\u2026`;
  });

  // The page's one description tag says what this course is. The server's stays where it served this course's page
  // (decision 25); a course reached inside the app gets its catalog description, or its name until that loads. The
  // layout sets the next page's on leaving, and the canonical link throughout.
  $effect(() => {
    const name = title ? `${code} ${title}` : code;
    setDescription(
      summary === "" ? `${name} at Carnegie Mellon University.` : summary,
      canonicalPath(page.url.pathname, page.url.searchParams),
    );
  });
</script>

<Title value={title ? `${code} ${title}` : code} />
