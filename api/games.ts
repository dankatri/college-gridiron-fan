import { SEASON_YEAR } from '../src/lib/season-config';
import { gamesCacheKey, linesCacheKey } from '../src/server/cache-keys';
import { loadPlayoffSeeds } from '../src/server/pick-routes';
import { readPublishedCache } from '../src/server/read-published-cache';

export const config = {
  runtime: 'edge',
};

export default async function handler(): Promise<Response> {
  try {
    const [{ data, ...metadata }, seeds, lines] = await Promise.all([
      readPublishedCache<unknown[]>(gamesCacheKey(SEASON_YEAR)),
      loadPlayoffSeeds(),
      readPublishedCache<Record<string, unknown>>(linesCacheKey(SEASON_YEAR)),
    ]);
    const lineById = lines.data && typeof lines.data === 'object' && !Array.isArray(lines.data) ? lines.data : {};
    const games = (Array.isArray(data) ? data : []).map(game => {
      const id = (game as { id?: unknown }).id;
      return { ...(game as object), line: typeof id === 'string' ? lineById[id] ?? null : null };
    });
    // The version has to change when seeds or lines are published, or clients
    // that already hold the games would discard them.
    // An unknown games version stays unknown, so clients never trust a made-up one.
    const contentVersion = metadata.contentVersion === null
      ? null
      : `${metadata.contentVersion}|${seeds ? seeds.map(seed => seed.id).join(',') : 'no-seeds'}|${lines.contentVersion ?? 'no-lines'}`;
    return new Response(JSON.stringify({ games, seeds, ...metadata, contentVersion }), {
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
