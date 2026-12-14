<script lang="ts">
  import { HOME_TITLE, SITE_NAME } from "$lib/core/seo";

  let {
    value,
    full,
  }: {
    /** Page name; the document title becomes "{value} | CMU Courses". Omit for the home page's title. */
    value?: string;
    /** The whole title instead, such as the home page's. */
    full?: string;
  } = $props();
</script>

<svelte:head>
  <title>{full ?? (value ? `${value} | ${SITE_NAME}` : HOME_TITLE)}</title>
</svelte:head>
