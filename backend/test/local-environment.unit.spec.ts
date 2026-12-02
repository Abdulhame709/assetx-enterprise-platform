import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadLocalEnvironment } from '../src/bootstrap/local-environment';

describe('loadLocalEnvironment', () => {
  it('loads local values but preserves values provided by the host process', () => {
    const directory = mkdtempSync(join(tmpdir(), 'assetx-env-'));
    const environmentPath = join(directory, '.env');
    const environment: Record<string, string | undefined> = {
      PORT: '3999',
    };

    try {
      writeFileSync(environmentPath, 'PORT=3001\nLOCAL_TEST_VALUE="loaded"\n', 'utf8');

      expect(loadLocalEnvironment(environmentPath, environment)).toBe(true);
      expect(environment.PORT).toBe('3999');
      expect(environment.LOCAL_TEST_VALUE).toBe('loaded');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('never reads a local file in production or changes the supplied host environment', () => {
    const directory = mkdtempSync(join(tmpdir(), 'assetx-prod-env-'));
    const environmentPath = join(directory, '.env');
    const environment: Record<string, string | undefined> = {
      NODE_ENV: 'production',
      DATABASE_URL: 'host-supplied-connection',
    };

    try {
      writeFileSync(
        environmentPath,
        'NODE_ENV=development\nDATABASE_URL=local-connection\nLOCAL_ONLY=must-not-load\n',
        'utf8',
      );

      expect(loadLocalEnvironment(environmentPath, environment)).toBe(false);
      expect(environment).toEqual({ NODE_ENV: 'production', DATABASE_URL: 'host-supplied-connection' });
      // Reading a directory would throw; this also proves the early return precedes file access.
      expect(loadLocalEnvironment(directory, environment)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('does nothing when the local environment file is absent', () => {
    const environment: Record<string, string | undefined> = {};
    expect(loadLocalEnvironment('/tmp/assetx-env-file-that-does-not-exist', environment)).toBe(false);
    expect(environment).toEqual({});
  });
});
