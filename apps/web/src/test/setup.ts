import { config } from '@vue/test-utils';

import { i18n } from '../lib/i18n';

/** Every mounted component gets the app's i18n, in German — the language the assertions use. */
config.global.plugins.push(i18n);

/**
 * jsdom renders <dialog> but implements none of its modal methods, so a
 * component calling showModal() would throw. Modelled down to what the
 * components rely on: the open state and the close event.
 */
// Absent in a test file that runs under the node environment (contrast.test.ts).
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(returnValue?: string): void {
    this.open = false;
    if (returnValue !== undefined) this.returnValue = returnValue;
    this.dispatchEvent(new Event('close'));
  };
}

/**
 * A clock that never goes back. Vue drops an event that looks older than its
 * handler (`Date.now()` of both), and under WSL the system clock is set back
 * now and then, by a second or more: a click in a test then did nothing, and
 * some test failed, a different one each time. Fake timers replace `Date`
 * themselves and are not affected.
 */
const systemNow = Date.now.bind(Date);
let latest = 0;
Date.now = () => (latest = Math.max(latest, systemNow()));
