import { SEASON_YEAR } from '../src/lib/season-config';
import { gamesCacheKey } from '../src/server/cache-keys';
import { loadPlayoffSeeds } from '../src/server/pick-routes';
import { readPublishedCache } from '../src/server/read-published-cache';

export const config = {
  runtime: 'edge',
};

export default async function handler(): Promise<Response> {
  try {
    const [{ data, ...metadata }, seeds] = await Promise.all([
      readPublishedCache<unknown[]>(gamesCacheKey(SEASON_YEAR)),
      loadPlayoffSeeds(),
    ]);
    return new Response(JSON.stringify({ games: Array.isArray(data) ? data : [], seeds, ...metadata }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        // Scores arrive every few minutes on a game day, as for schedules.
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300',
      },
    });
  } catch (error) {
    console.error('[api/games] Error:', error);
    return new Response(JSON.stringify({ games: [], seeds: null, error: 'Failed to load games' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
}
