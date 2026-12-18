import '@fortawesome/fontawesome-svg-core/styles.css';

import { config } from '@fortawesome/fontawesome-svg-core';

/*
 * FontAwesome's CSS comes as a bundled file from this origin instead of a
 * <style> element the library inserts on the first icon. The admin area's
 * Content-Security-Policy allows no inline styles (apps/api/src/admin/gate.ts),
 * and there the inserted element was blocked: icons lost their size and grew to
 * fill their box. Imported first by both entry points.
 */
config.autoAddCss = false;
