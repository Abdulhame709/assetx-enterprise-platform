// Cross-platform replacement for scripts/prepare-standalone.sh.
//
// Next.js `output: 'standalone'` does not copy `.next/static` or `public` into
// the standalone folder, so the standalone server would serve pages without
// CSS/JS. This script copies them. It runs on Windows, macOS and Linux, unlike
// the previous POSIX `NODE_ENV=production ... && ./scripts/*.sh` invocation.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const webRoot = dirname(scriptsDir);
const nextDir = join(webRoot, '.next');
const standaloneDir = join(nextDir, 'standalone');

mkdirSync(join(standaloneDir, '.next'), { recursive: true });

const staticSource = join(nextDir, 'static');
const staticTarget = join(standaloneDir, '.next', 'static');
if (existsSync(staticSource)) {
  rmSync(staticTarget, { recursive: true, force: true });
  cpSync(staticSource, staticTarget, { recursive: true });
}

const publicSource = join(webRoot, 'public');
if (existsSync(publicSource)) {
  const publicTarget = join(standaloneDir, 'public');
  rmSync(publicTarget, { recursive: true, force: true });
  cpSync(publicSource, publicTarget, { recursive: true });
}
