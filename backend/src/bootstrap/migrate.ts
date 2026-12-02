import 'reflect-metadata';
import { PostgresDatabase } from '../infrastructure/database/postgres.database';
import { applyMigrations } from './migrations';
import { assertProductionDatabaseTls } from './production-config';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL_REQUIRED_FOR_MIGRATIONS');
  }

  assertProductionDatabaseTls(databaseUrl);
  const db = new PostgresDatabase(databaseUrl);
  try {
    await applyMigrations(db);
    console.log('AssetX migrations applied successfully');
  } finally {
    await db.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const code = (error as { code?: unknown } | null)?.code;
    const category = error instanceof Error && error.message.startsWith('PRODUCTION_CONFIG_INVALID:')
      ? 'PRODUCTION_CONFIG_INVALID'
      : typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'MIGRATION_FAILED';
    // Driver/parser errors may contain connection values or SQL row details.
    console.error(`AssetX migrations failed (${category}); inspect protected configuration and database logs`);
    process.exit(1);
  });
}

export { main };
