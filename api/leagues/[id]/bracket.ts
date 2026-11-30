import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../../src/server/db';
import { bracketPicks } from '../../../src/server/schema';
import { SEASON_YEAR } from '../../../src/lib/season-config';
import { bracketLockTime, validateBracketPicks, validateFinalScore } from '../../../src/lib/playoff-bracket';
import { loadPickGameFacts, loadPlayoffSeeds, requireLeagueMember } from '../../../src/server/pick-routes';
import { errorResponse, HttpError, jsonResponse } from '../../../src/server/http';

export const config = {
  runtime: 'edge',
};

const saveSchema = z.object({
  picks: z.record(z.string(), z.unknown()),
  finalScore: z.object({ winnerScore: z.number(), loserScore: z.number() }).nullable().optional(),
});

export default async function handler(request: Request): Promise<Response> {
  try {
    const { leagueId, user } = await requireLeagueMember(request);
    const where = and(eq(bracketPicks.leagueId, leagueId), eq(bracketPicks.userId, user.id), eq(bracketPicks.season, SEASON_YEAR));

    if (request.method === 'GET') {
      const [row] = await db
        .select({
          picks: bracketPicks.picks, winnerScore: bracketPicks.finalWinnerScore, loserScore: bracketPicks.finalLoserScore,
        })
        .from(bracketPicks).where(where).limit(1);
      return jsonResponse({
        picks: row?.picks ?? {},
        finalScore: row && row.winnerScore !== null && row.loserScore !== null
          ? { winnerScore: row.winnerScore, loserScore: row.loserScore } : null,
      });
    }

    if (request.method !== 'PUT') return jsonResponse({ error: 'Method not allowed' }, 405);

    const parsed = saveSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, 'Invalid bracket');
    if (!await loadPlayoffSeeds()) throw new HttpError(409, 'The playoff field has not been set yet');
    const lock = bracketLockTime(await loadPickGameFacts({ playoff: true }));
    if (lock === null) throw new HttpError(409, 'The playoff schedule has not been published yet');
    if (new Date() >= lock) throw new HttpError(409, 'The playoff has started and brackets are locked');

    const validation = validateBracketPicks(parsed.data.picks);
    if (!validation.ok) throw new HttpError(400, validation.error ?? 'Invalid bracket');
    const finalScore = parsed.data.finalScore ?? null;
    if (finalScore !== null && !validateFinalScore(finalScore)) {
      throw new HttpError(400, 'The final score needs a winner that outscores the loser');
    }

    const values = {
      leagueId, userId: user.id, season: SEASON_YEAR, picks: parsed.data.picks as Record<string, number>,
      finalWinnerScore: finalScore?.winnerScore ?? null, finalLoserScore: finalScore?.loserScore ?? null,
    };
    await db.insert(bracketPicks).values(values).onConflictDoUpdate({
      target: [bracketPicks.leagueId, bracketPicks.userId, bracketPicks.season],
      set: {
        picks: values.picks, finalWinnerScore: values.finalWinnerScore, finalLoserScore: values.finalLoserScore,
        updatedAt: sql`now()`,
      },
    });
    return jsonResponse({ saved: true });
  } catch (error) {
    return errorResponse(error);
  }
}
