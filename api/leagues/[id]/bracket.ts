import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../src/server/db';
import { writeLateBracketPick, writeOriginalBracket } from '../../../src/server/bracket-storage';
import { bracketPicks } from '../../../src/server/schema';
import { SEASON_YEAR } from '../../../src/lib/season-config';
import { isGameLocked } from '../../../src/lib/game-picks';
import { actualBracketMatchups, BRACKET_COMPLETION_BONUS, bracketLockTime, canPickLate, completionBonus, isBracketComplete, isSlotId, PLAYOFF_TEAMS, validateBracketPicks, validateFinalScore } from '../../../src/lib/playoff-bracket';
import { loadPickGameFacts, loadPlayoffSeeds, requireLeagueMember } from '../../../src/server/pick-routes';
import { errorResponse, HttpError, jsonResponse } from '../../../src/server/http';

export const config = {
  runtime: 'edge',
};

const originalSchema = z.object({
  picks: z.record(z.string(), z.unknown()),
  finalScore: z.object({ winnerScore: z.number(), loserScore: z.number() }).nullable().optional(),
}).strict();
const lateSchema = z.object({
  slot: z.string().refine(isSlotId), gameId: z.string().min(1).max(32), seed: z.number().int().min(1).max(PLAYOFF_TEAMS),
}).strict();

export default async function handler(request: Request): Promise<Response> {
  try {
    const { leagueId, user } = await requireLeagueMember(request);
    const owner = { leagueId, userId: user.id, season: SEASON_YEAR };
    const where = and(eq(bracketPicks.leagueId, leagueId), eq(bracketPicks.userId, user.id), eq(bracketPicks.season, SEASON_YEAR));
    const readBracket = async () => (await db.select().from(bracketPicks).where(where).limit(1))[0];

    if (request.method === 'GET') {
      const [row, games] = await Promise.all([readBracket(), loadPickGameFacts({ playoff: true })]);
      return jsonResponse({
        picks: row?.picks ?? {},
        latePicks: row?.latePicks ?? {},
        bonusPoints: completionBonus(row?.picks ?? {}, row?.updatedAt ?? null, bracketLockTime(games)),
        finalScore: row && row.finalWinnerScore !== null && row.finalLoserScore !== null
          ? { winnerScore: row.finalWinnerScore, loserScore: row.finalLoserScore } : null,
      });
    }

    if (request.method !== 'PUT') return jsonResponse({ error: 'Method not allowed' }, 405);

    const parsed = z.union([originalSchema, lateSchema]).safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Invalid bracket');
    const [seeds, games] = await Promise.all([loadPlayoffSeeds(), loadPickGameFacts({ playoff: true })]);
    if (!seeds) throw new HttpError(409, 'The playoff field has not been set yet');
    const lock = bracketLockTime(games);
    if (lock === null) throw new HttpError(409, 'The playoff schedule has not been published yet');

    if ('slot' in parsed.data) {
      const { slot, gameId, seed } = parsed.data;
      const matchup = actualBracketMatchups(games, seeds).get(slot);
      const now = new Date();
      if (now < lock) throw new HttpError(409, 'Late picks open after the playoff starts');
      if (!matchup || matchup.game.id !== gameId || !matchup.teams.includes(seed)) {
        throw new HttpError(400, 'Pick a team in the confirmed matchup');
      }
      if (isGameLocked(matchup.game, now)) throw new HttpError(409, 'This game has already kicked off');

      const result = await db.execute(writeLateBracketPick(owner, slot, { gameId, seed }, matchup.teams, matchup.game.kickoff));
      if (!result.rows.length) {
        const row = await readBracket();
        if (!canPickLate(row?.picks[slot], matchup)) throw new HttpError(409, 'Your original pick is still in this matchup');
        throw new HttpError(409, 'This game has already kicked off');
      }
      return jsonResponse({ saved: true });
    }

    if (new Date() >= lock) throw new HttpError(409, 'The playoff has started and brackets are locked');

    const validation = validateBracketPicks(parsed.data.picks);
    if (!validation.ok || !validation.picks) throw new HttpError(400, validation.error ?? 'Invalid bracket');
    const finalScore = parsed.data.finalScore ?? null;
    if (finalScore !== null && !validateFinalScore(finalScore)) {
      throw new HttpError(400, 'The final score needs a winner that outscores the loser');
    }

    const result = await db.execute(writeOriginalBracket(owner, validation.picks, finalScore, lock.toISOString()));
    if (!result.rows.length) throw new HttpError(409, 'The playoff has started and original brackets are locked');
    return jsonResponse({ saved: true, bonusPoints: isBracketComplete(validation.picks) ? BRACKET_COMPLETION_BONUS : 0 });
  } catch (error) {
    return errorResponse(error);
  }
}
