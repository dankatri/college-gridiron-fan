import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../src/server/db';
import { gamePicks } from '../../../src/server/schema';
import { SEASON_YEAR } from '../../../src/lib/season-config';
import { GAME_PICK_START_WEEK, isGameLocked } from '../../../src/lib/game-picks';
import { loadPickGameFacts, requireLeagueMember } from '../../../src/server/pick-routes';
import { errorResponse, HttpError, jsonResponse } from '../../../src/server/http';

export const config = {
  runtime: 'edge',
};

const MAX_PICKS_PER_REQUEST = 200;
const saveSchema = z.object({
  picks: z.array(z.object({
    gameId: z.string().min(1).max(32),
    pick: z.enum(['home', 'away']).nullable(),
  })).min(1).max(MAX_PICKS_PER_REQUEST),
});

export default async function handler(request: Request): Promise<Response> {
  try {
    const { leagueId, user } = await requireLeagueMember(request);

    if (request.method === 'GET') {
      const rows = await db
        .select({ gameId: gamePicks.gameId, week: gamePicks.week, pick: gamePicks.pick })
        .from(gamePicks)
        .where(and(eq(gamePicks.leagueId, leagueId), eq(gamePicks.userId, user.id), eq(gamePicks.season, SEASON_YEAR)));
      return jsonResponse({ picks: rows });
    }

    if (request.method !== 'PUT') return jsonResponse({ error: 'Method not allowed' }, 405);

    const parsed = saveSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Invalid game picks');
    const requested = new Map(parsed.data.picks.map(entry => [entry.gameId, entry.pick]));
    const facts = new Map((await loadPickGameFacts({ ids: [...requested.keys()] })).map(game => [game.id, game]));

    // The client hides locked games, but this is what actually holds the line.
    const now = new Date();
    for (const gameId of requested.keys()) {
      const game = facts.get(gameId);
      if (!game || game.playoff !== null || game.week < GAME_PICK_START_WEEK) {
        throw new HttpError(400, 'One of those games cannot be picked');
      }
      if (isGameLocked(game, now)) throw new HttpError(409, 'One of those games has already kicked off and can no longer be changed');
    }

    const toSave = [...requested].flatMap(([gameId, pick]) => pick && facts.get(gameId)
      ? [{ leagueId, userId: user.id, season: SEASON_YEAR, gameId, week: facts.get(gameId)!.week, pick }]
      : []);
    const toClear = [...requested].filter(([, pick]) => pick === null).map(([gameId]) => gameId);
    if (toSave.length) {
      await db.insert(gamePicks).values(toSave).onConflictDoUpdate({
        target: [gamePicks.leagueId, gamePicks.userId, gamePicks.season, gamePicks.gameId],
        set: { pick: sql`excluded.pick`, week: sql`excluded.week`, updatedAt: sql`now()` },
      });
    }
    for (const gameId of toClear) {
      await db.delete(gamePicks).where(and(
        eq(gamePicks.leagueId, leagueId), eq(gamePicks.userId, user.id),
        eq(gamePicks.season, SEASON_YEAR), eq(gamePicks.gameId, gameId),
      ));
    }
    return jsonResponse({ saved: toSave.length, cleared: toClear.length });
  } catch (error) {
    return errorResponse(error);
  }
}
