import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { AUDIT_EVENTS } from './audit.js';
import { formatLogEvent } from './log.js';

test('one line: prefix, event, level, then the fields in order', () => {
  assert.equal(
    formatLogEvent('warn', 'AUTH_FORBIDDEN', {
      user: 'uX',
      permission: 'plan.write',
      skip: undefined,
    }),
    'sevenbowls event=AUTH_FORBIDDEN level=warn user=uX permission=plan.write',
  );
});

test('values that would break the line are quoted and stay on one line', () => {
  assert.equal(
    formatLogEvent('error', 'X', { message: 'two\nlines "quoted"', empty: '' }),
    'sevenbowls event=X level=error message="two lines \\"quoted\\"" empty=""',
  );
});

test('DEV.md documents every audit event', () => {
  const devMd = readFileSync(new URL('../../../../DEV.md', import.meta.url), 'utf8');
  for (const event of AUDIT_EVENTS)
    assert.ok(devMd.includes(`\`${event}\``), `DEV.md lacks ${event}`);
});
