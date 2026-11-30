import { beginCacheRun } from './lib/cache';
import { refreshLines } from './lib/refresh-football';
import { requireEnv, runScript } from './lib/runner';

await runScript('refresh-lines', async () => {
  requireEnv('CFBD_API_KEY');
  requireEnv('DATABASE_URL');
  await refreshLines(await beginCacheRun());
});
