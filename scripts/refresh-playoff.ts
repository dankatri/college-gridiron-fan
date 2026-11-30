import { beginCacheRun } from './lib/cache';
import { refreshPlayoff } from './lib/refresh-football';
import { requireEnv, runScript } from './lib/runner';

await runScript('refresh-playoff', async () => {
  requireEnv('CFBD_API_KEY');
  requireEnv('DATABASE_URL');
  await refreshPlayoff(await beginCacheRun());
});
