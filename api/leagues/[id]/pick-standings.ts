import { and, eq } from 'drizzle-orm';
import { db } from '../../../src/server/db';
import { bracketPicks, gamePicks, leagueMembers, users } from '../../../src/server/schema';
import { SEASON_YEAR } from '../../../src/lib/season-config';
import type { PickSide } from '../../../src/lib/game-picks';
import type { BracketPicks } from '../../../src/lib/playoff-bracket';
import { computePickStandings } from '../../../src/server/pick-standings';
import { loadPickGameFacts, loadPlayoffSeeds, requireLeagueMember } from '../../../src/server/pick-routes';
import { errorResponse, jsonResponse } from '../../../src/server/http';

export const config = {
  runtime: 'edge',
};

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') return jsonResponse({ error: 'Method not allowed' }, 405);
  try {
    const { leagueId } = await requireLeagueMember(request);
    const [members, pickRows, bracketRows, games, seeds] = await Promise.all([
      db.select({ userId: leagueMembers.userId, username: users.displayName, avatarUrl: users.avatarUrl })
        .from(leagueMembers).innerJoin(users, eq(users.id, leagueMembers.userId))
        .where(eq(leagueMembers.leagueId, leagueId)),
      db.select({ userId: gamePicks.userId, gameId: gamePicks.gameId, pick: gamePicks.pick })
        .from(gamePicks).where(and(eq(gamePicks.leagueId, leagueId), eq(gamePicks.season, SEASON_YEAR))),
      db.select({
        userId: bracketPicks.userId, picks: bracketPicks.picks,
        latePicks: bracketPicks.latePicks, savedAt: bracketPicks.updatedAt,
        winnerScore: bracketPicks.finalWinnerScore, loserScore: bracketPicks.finalLoserScore,
      }).from(bracketPicks).where(and(eq(bracketPicks.leagueId, leagueId), eq(bracketPicks.season, SEASON_YEAR))),
      loadPickGameFacts({ completedOrPlayoff: true }),
      loadPlayoffSeeds(),
    ]);

    const picksByUser = new Map<string, Record<string, PickSide>>();
    for (const row of pickRows) {
      const picks = picksByUser.get(row.userId) ?? {};
      picks[row.gameId] = row.pick;
      picksByUser.set(row.userId, picks);
    }
    const bracketByUser = new Map(bracketRows.map(row => [row.userId, {
      picks: row.picks as BracketPicks,
      latePicks: row.latePicks, savedAt: row.savedAt,
      finalScore: row.winnerScore !== null && row.loserScore !== null
        ? { winnerScore: row.winnerScore, loserScore: row.loserScore } : null,
    }]));

    return jsonResponse({
      standings: computePickStandings({ members, picksByUser, bracketByUser, games, seeds: seeds ?? [] }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
