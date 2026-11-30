import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './db';
import { leagueMembers } from './schema';
import { requireUser } from './auth-utils';
import { HttpError } from './http';
import { SEASON_YEAR } from '../lib/season-config';
import { playoffCacheKey } from './cache-keys';
import { projectPickGames } from './cache-projections';
import { readPublishedCache } from './read-published-cache';
import { PLAYOFF_TEAMS, type PlayoffSeed } from '../lib/playoff-bracket';
import type { PickGameFacts } from '../lib/game-picks';

/** Resolves the caller and proves they belong to the league in the URL. */
export async function requireLeagueMember(request: Request) {
  const leagueId = new URL(request.url).pathname.split('/')[3];
  if (!leagueId) throw new HttpError(400, 'League ID is required');
  const user = await requireUser(request);
  const membership = await db
    .select({ userId: leagueMembers.userId })
    .from(leagueMembers)
    .where(and(eq(leagueMembers.leagueId, leagueId), eq(leagueMembers.userId, user.id)))
    .limit(1);
  if (!membership[0]) throw new HttpError(403, 'You are not a member of this league');
  return { leagueId, user };
}

export async function loadPickGameFacts(filter: Parameters<typeof projectPickGames>[1]): Promise<PickGameFacts[]> {
  const result = await db.execute<{ game: PickGameFacts }>(projectPickGames(SEASON_YEAR, filter));
  return result.rows.map(row => row.game);
}

const seedsSchema = z.array(z.object({
  seed: z.number().int(), id: z.string(), name: z.string(), logo: z.string().nullable(),
})).length(PLAYOFF_TEAMS);

/** Null until the committee's field has been established and published. */
export async function loadPlayoffSeeds(): Promise<PlayoffSeed[] | null> {
  const { data } = await readPublishedCache<unknown>(playoffCacheKey(SEASON_YEAR));
  const parsed = seedsSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
