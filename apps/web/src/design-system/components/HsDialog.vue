<script setup lang="ts">
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { nextTick, onMounted, useId, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import HsButton from './HsButton.vue';

/**
 * A modal dialog on the native <dialog> element (after eunomia's EuDialog):
 * showModal() brings focus trapping, Escape-to-close and the top layer.
 * The layout rules (Notes/hestia-plan.md §2.9): at most 90 % of the viewport
 * high, header and footer fixed, only the body scrolls.
 */
const props = defineProps<{ open: boolean; title: string; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();

const dialogRef = useTemplateRef<HTMLDialogElement>('dialog');
const titleId = useId();

/** Mirrors `open` onto the native element — the only place it is opened or closed. */
function sync(): void {
  const dialog = dialogRef.value;
  if (!dialog) return;
  if (props.open && !dialog.open) {
    dialog.showModal();
    // A dialog always begins at the top: the element stays mounted between
    // opens, and whether the engine keeps the old scroll offset over
    // display:none differs (eunomia issues.md 13). Not before showModal():
    // without a layout box the write is ignored.
    const body = dialog.querySelector<HTMLElement>('.hs-dialog__body');
    if (body) body.scrollTop = 0;
    // showModal() focuses the close button, the first focusable element. The
    // first field of the body is where the user wants to be.
    void nextTick(() => {
      if (body) body.scrollTop = 0;
      dialog
        .querySelector<HTMLElement>(
          '.hs-dialog__body input, .hs-dialog__body select, .hs-dialog__body textarea',
        )
        ?.focus();
    });
  }
  if (!props.open && dialog.open) dialog.close();
}

watch(() => props.open, sync);
// Not `immediate`: that runs before the template ref exists, and a dialog
// mounted already open would never show.
onMounted(sync);
</script>

<template>
  <dialog
    ref="dialog"
    class="hs-dialog"
    :class="{ 'is-wide': wide }"
    :aria-labelledby="titleId"
    @close="emit('close')"
    @cancel="emit('close')"
  >
    <header class="hs-dialog__header">
      <h2 :id="titleId" class="hs-dialog__title">{{ title }}</h2>
      <HsButton
        class="hs-dialog__close"
        variant="ghost"
        icon-only
        :icon="faXmark"
        :aria-label="t('common.close')"
        @click="emit('close')"
      />
    </header>
    <div class="hs-dialog__body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="hs-dialog__footer">
      <slot name="footer" />
    </footer>
  </dialog>
</template>

<style scoped>
.hs-dialog {
  /* An edge as well as a shadow: in dark mode the surface is only a shade
     above the dimmed page, and without the border it has no outline. */
  border: 1px solid var(--hs-color-border);
  border-radius: var(--hs-radius-l);
  box-shadow: var(--hs-shadow-raised);
  padding: 0;
  color: var(--hs-color-text);
  background-color: var(--hs-color-surface);
  min-width: min(30rem, calc(100vw - 2rem));
  max-width: min(32rem, calc(100vw - 2rem));
  max-height: 90vh;
}

/* The display mask is wider than the create form on purpose (eunomia's
   dialog-design.md), so the floor rises with the ceiling. */
.hs-dialog.is-wide {
  min-width: min(38rem, calc(100vw - 2rem));
  max-width: min(44rem, calc(100vw - 2rem));
}

/* Only the open dialog is a flex column; unscoped to [open] the rule would
   outrank the UA's `dialog:not([open]) { display: none }`. */
.hs-dialog[open] {
  display: flex;
  flex-direction: column;
}

.hs-dialog::backdrop {
  background-color: rgb(20 10 5 / 55%);
}

.hs-dialog__header {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  /* The right padding keeps the corner free for the close button. */
  padding: 1rem 3.5rem 1rem 1.25rem;
  border-bottom: 1px solid var(--hs-color-border);
}

.hs-dialog__close {
  position: absolute;
  top: 0.35rem;
  right: 0.35rem;
}

.hs-dialog__title {
  margin: 0;
  font-size: 1.25rem;
}

/* The only scrolling region; min-height: 0 lets the flex child shrink below
   its content so overflow-y takes effect. */
.hs-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 1.25rem;
}

.hs-dialog__footer {
  flex: 0 0 auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.75rem;
  padding: 1rem 1.25rem;
  border-top: 1px solid var(--hs-color-border);
}
</style>
