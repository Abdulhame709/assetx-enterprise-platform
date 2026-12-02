/**
 * Vercel serverless entry point.
 *
 * Vercel's Node.js runtime hands us plain Node `req`/`res` objects, so the same
 * Express instance Nest builds can serve the request directly. The application
 * is initialised once per warm instance and reused across invocations.
 *
 * `dist/` must exist before deployment; `vercel.json` runs `npm run build` and
 * includes `dist/**` in the function bundle.
 */
require('reflect-metadata');
const { createApplication } = require('../dist/bootstrap/create-app');
const { assertProductionConfig } = require('../dist/bootstrap/production-config');

let appPromise;

function getApplication() {
  if (!appPromise) {
    appPromise = (async () => {
      assertProductionConfig();
      const app = await createApplication();
      await app.init();
      return app;
    })().catch((error) => {
      // Reset so the next invocation can retry a transient cold-start failure.
      appPromise = undefined;
      throw error;
    });
  }
  return appPromise;
}

module.exports = async (req, res) => {
  try {
    const app = await getApplication();
    return app.getHttpAdapter().getInstance()(req, res);
  } catch (error) {
    // Never echo the error: it may contain connection details.
    // eslint-disable-next-line no-console
    console.error('FATAL', error instanceof Error ? error.message : 'unknown');
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
    }
    res.end(JSON.stringify({ data: null, error: { code: 'INTERNAL_ERROR', message: 'internal_error', details: {} } }));
  }
};
