import assert from 'node:assert/strict';
import { test } from 'node:test';

import { FAMILY_A, FAMILY_B, migratedWithAppRole, openTestDatabase } from '../test/harness.js';
import { withConnection, withFamily } from './transaction.js';

/**
 * Invariant I-1 (Notes/sevenbowls-plan.md §2.12), proven against the database
 * itself: the app role sees and writes a family table only inside withFamily,
 * and only that family's rows. `rls_probe` stands in for the family tables the
 * later packages bring; it is put under RLS exactly as they will be.
 */
test('row-level security keeps the families apart', async (t) => {
  const opened = await openTestDatabase(t);
  if (!opened) return;
  const { owner } = opened;
  const app = await migratedWithAppRole(opened);

  try {
    // Rows of both families, written by the owner (superuser: past the policies).
    await owner.query(
      `INSERT INTO rls_probe (id, family_id, label) VALUES
         ('pA1', $1, 'a1'), ('pA2', $1, 'a2'), ('pB1', $2, 'b1')`,
      [FAMILY_A.id, FAMILY_B.id],
    );

    await t.test('without a family a query sees nothing', async () => {
      const result = await app.query('SELECT * FROM rls_probe');
      assert.equal(result.rowCount, 0);
    });

    await t.test('without a family nothing can be written', async () => {
      await assert.rejects(
        app.query(`INSERT INTO rls_probe (id, family_id, label) VALUES ('pX', $1, 'x')`, [
          FAMILY_A.id,
        ]),
        /row-level security/,
      );
    });

    await t.test('with a family exactly its rows are visible', async () => {
      const labels = await withFamily(app, FAMILY_A.id, async (client) => {
        const result = await client.query<{ label: string }>(
          'SELECT label FROM rls_probe ORDER BY label',
        );
        return result.rows.map((row) => row.label);
      });
      assert.deepEqual(labels, ['a1', 'a2']);
    });

    await t.test("another family's rows can be neither changed nor written", async () => {
      await withFamily(app, FAMILY_A.id, async (client) => {
        const updated = await client.query(`UPDATE rls_probe SET label = 'x' WHERE id = 'pB1'`);
        assert.equal(updated.rowCount, 0);
        const deleted = await client.query(`DELETE FROM rls_probe WHERE id = 'pB1'`);
        assert.equal(deleted.rowCount, 0);
      });
      await assert.rejects(
        withFamily(app, FAMILY_A.id, (client) =>
          client.query(`INSERT INTO rls_probe (id, family_id, label) VALUES ('pX', $1, 'x')`, [
            FAMILY_B.id,
          ]),
        ),
        /row-level security/,
      );
      await assert.rejects(
        withFamily(app, FAMILY_A.id, (client) =>
          client.query(`UPDATE rls_probe SET family_id = $1 WHERE id = 'pA1'`, [FAMILY_B.id]),
        ),
        /row-level security/,
      );
      const b = await owner.query<{ label: string }>(
        `SELECT label FROM rls_probe WHERE id = 'pB1'`,
      );
      assert.equal(b.rows[0]?.label, 'b1');
    });

    await t.test('the family ends with the transaction', async () => {
      // One session throughout: after a transaction-local setting the session
      // holds '' instead of NULL — current_family_id() must read that as none.
      await withConnection(app, async (client) => {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('sevenbowls.family_id', $1, true)`, [FAMILY_A.id]);
        await client.query('COMMIT');
        const result = await client.query('SELECT * FROM rls_probe');
        assert.equal(result.rowCount, 0);
      });
    });

    await t.test('the app role cannot switch the policies off', async () => {
      await assert.rejects(app.query('ALTER TABLE rls_probe DISABLE ROW LEVEL SECURITY'), /owner/);
      await assert.rejects(app.query('SET row_security = off; SELECT * FROM rls_probe'));
    });
  } finally {
    await app.end();
    await owner.end();
  }
});
