import { ref } from 'vue';

/**
 * What the current page is about when its route alone cannot say: a dish's
 * name (Slice 12). The page sets it once it knows and clears it when it
 * goes; the window title (router/index.ts) follows. A module of its own, so
 * a page sets it without importing the router that imports the page.
 */
export const pageSubject = ref<string | null>(null);
