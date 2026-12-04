import { PGlite } from '@electric-sql/pglite';
import { PGliteDatabase } from '../src/infrastructure/database/pglite.database';
import { initLocalDatabase } from '../src/bootstrap/db-init';

/**
 * The offline local runtime (`npm run dev:offline`) relies on the embedded
 * database plus the demo dataset. Migration 011 replaced the category name
 * constraint, so this guards the seed against ON CONFLICT target drift.
 */
describe('Offline demo seed', () => {
  it('boots the demo tenant with assets and a working admin login', async () => {
    const previous = process.env.ASSETX_SEED_DEMO;
    process.env.ASSETX_SEED_DEMO = '1';
    const pg = new PGlite();
    try {
      await initLocalDatabase(pg);
      const db = new PGliteDatabase(pg);

      const assets = await db.query<{ c: number }>('SELECT count(*)::int c FROM assets');
      expect(assets.rows[0].c).toBeGreaterThan(0);

      const auth = await db.query<{ username: string; is_active: boolean }>(
        'SELECT username, is_active FROM authenticate_user($1)',
        ['admin'],
      );
      expect(auth.rows[0]).toMatchObject({ username: 'admin', is_active: true });
    } finally {
      if (previous === undefined) delete process.env.ASSETX_SEED_DEMO;
      else process.env.ASSETX_SEED_DEMO = previous;
      await pg.close();
    }
  }, 180_000);
});
