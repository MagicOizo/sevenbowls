<script setup lang="ts">
import type { IconDefinition } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { computed } from 'vue';

/**
 * The button of the design system (after eunomia's EuButton). `to` makes it a
 * router link and `href` a plain link, for an action that leads somewhere — a
 * real link opens in a new tab and answers a middle click.
 */
const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost';
    icon?: IconDefinition;
    iconOnly?: boolean;
    disabled?: boolean;
    type?: 'button' | 'submit' | 'reset';
    /** Required when iconOnly is true — otherwise screen readers meet a nameless button. */
    ariaLabel?: string;
    /** The native tooltip; a disabled button takes no focus, so this is how it says why. */
    title?: string;
    to?: string;
    href?: string;
  }>(),
  {
    variant: 'primary',
    icon: undefined,
    iconOnly: false,
    disabled: false,
    type: 'button',
    ariaLabel: undefined,
    title: undefined,
    to: undefined,
    href: undefined,
  },
);

if (import.meta.env.DEV && props.iconOnly && !props.ariaLabel) {
  console.warn('[HsButton] icon-only buttons must set an ariaLabel for screen reader users.');
}

const classes = computed(() => [
  'hs-button',
  `hs-button--${props.variant}`,
  { 'hs-button--icon-only': props.iconOnly },
]);
</script>

<template>
  <RouterLink
    v-if="to"
    :to="to"
    :class="classes"
    :title="title"
    :aria-label="iconOnly ? ariaLabel : undefined"
  >
    <FontAwesomeIcon v-if="icon" :icon="icon" aria-hidden="true" />
    <span v-if="!iconOnly"><slot /></span>
  </RouterLink>
  <a
    v-else-if="href"
    :href="href"
    :class="classes"
    :title="title"
    :aria-label="iconOnly ? ariaLabel : undefined"
  >
    <FontAwesomeIcon v-if="icon" :icon="icon" aria-hidden="true" />
    <span v-if="!iconOnly"><slot /></span>
  </a>
  <button
    v-else
    :type="type"
    :class="classes"
    :title="title"
    :disabled="disabled"
    :aria-label="iconOnly ? ariaLabel : undefined"
  >
    <FontAwesomeIcon v-if="icon" :icon="icon" aria-hidden="true" />
    <span v-if="!iconOnly"><slot /></span>
  </button>
</template>

<style scoped>
.hs-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5em;
  min-height: var(--hs-touch-target);
  padding: 0.5em 1.25em;
  border: 2px solid transparent;
  border-radius: var(--hs-radius-m);
  font-family: var(--hs-font-body);
  font-size: 1rem;
  font-weight: 700;
  text-decoration: none;
  cursor: pointer;
  transition:
    background-color 120ms ease,
    border-color 120ms ease,
    color 120ms ease;
}

.hs-button:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.hs-button--primary {
  background-color: var(--hs-color-primary);
  border-color: var(--hs-color-primary);
  color: var(--hs-color-on-primary);
}

/* Mixing toward the label colour keeps the label's contrast in both modes:
   darker under a white label, lighter under a dark one. */
.hs-button--primary:hover:not(:disabled) {
  background-color: color-mix(in srgb, var(--hs-color-primary) 85%, var(--hs-color-text));
  border-color: color-mix(in srgb, var(--hs-color-primary) 85%, var(--hs-color-text));
}

.hs-button--secondary {
  background-color: transparent;
  border-color: var(--hs-color-primary-text);
  color: var(--hs-color-primary-text);
}

.hs-button--secondary:hover:not(:disabled) {
  background-color: var(--hs-color-primary-soft);
}

/* Low-emphasis icon actions (a dialog's close): muted at rest, primary on
   hover and focus — never competing with the content. */
.hs-button--ghost {
  background-color: transparent;
  color: var(--hs-color-text-muted);
  font-weight: 400;
}

.hs-button--ghost:hover:not(:disabled),
.hs-button--ghost:focus-visible {
  color: var(--hs-color-primary-text);
  background-color: var(--hs-color-primary-soft);
}

.hs-button--icon-only {
  min-width: var(--hs-touch-target);
  padding: 0.5em;
}
</style>
