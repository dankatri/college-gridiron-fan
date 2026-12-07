import pLimit from 'p-limit';
import { z } from 'zod';
import { SEASON_YEAR, REGULAR_SEASON_LAST_WEEK, weekForDate } from '../../src/lib/season-config';
import { buildGameLines, buildGameStatuses, buildPickGames, buildTeamSchedules, effectiveKickoff, pickGameRegressions } from '../../src/server/cfbd-transform';
import { getTeams, getGames, getGamePlayerStats, getLines, getRankings, type CfbdGame, type CfbdGamePlayers, type CfbdTeam } from '../../src/server/cfbd';
import { includedClassifications } from '../../src/server/classifications';
import { gamesCacheKey, linesCacheKey, liveStatsCacheKey, playoffCacheKey, playoffCandidateCacheKey, schedulesCacheKey, teamsCacheKey } from '../../src/server/cache-keys';
import type { CacheRun } from '../../src/server/cache-publication';
import { readPublishedCache } from '../../src/server/read-published-cache';
import { IncompleteSourceError, readCache, readPlayerIdentities, readSchedulePolicyFacts, refreshCache, type PlayerIdentity } from './cache';
import {
  assertScheduleCompleteness, buildAcceptedLiveStats, refreshWeeks, withoutOutOfScopeStats, withoutOutOfScopeTeams, type AcceptedLiveSnapshot,
} from './refresh-policy';
import { isFcsWeek } from '../../src/lib/week-divisions';
import type { GameLine, PickGame, PickTeam } from '../../src/lib/game-picks';
import { deriveSeeds, observeSeedCandidate, PLAYOFF_TEAMS, type SeedCandidate } from '../../src/lib/playoff-bracket';
import { logStep } from './runner';

export async function loadGameContext(): Promise<{
  teams: CfbdTeam[]; games: CfbdGame[]; outOfScopeTeamIds: Set<string>; outOfScopeTeams: Set<string>;
}> {
  const classifications = includedClassifications();
  const directory = await readPublishedCache<Array<{
    id: string; school: string; conference: string; classification?: string | null; logo: string | null;
    color: string | null; alternateColor: string | null;
  }>>(teamsCacheKey(SEASON_YEAR));
  const parsed = z.array(z.object({
    id: z.string().regex(/^\d+$/), school: z.string(), conference: z.string(),
    // Absent on directories cached before FCS support; such a row is still a
    // usable team, it simply carries no division label.
    classification: z.string().nullable().optional(),
    logo: z.string().nullable(), color: z.string().nullable(), alternateColor: z.string().nullable(),
  })).nonempty().safeParse(directory.data);
  // The directory is written by the players refresh, which may cover more
  // divisions than this run. A team with no label is treated as in scope.
  const inScope = (team: { classification?: string | null }) =>
    !team.classification || (classifications as readonly string[]).includes(team.classification.toLowerCase());
  const outOfScope = parsed.success ? parsed.data.filter(team => !inScope(team)) : [];
  const outOfScopeTeamIds = new Set(outOfScope.map(team => team.id));
  const outOfScopeTeams = new Set(outOfScope.map(team => team.school));
  const cachedTeams = parsed.success && directory.sourceCheckedAt &&
    Date.now() - Date.parse(directory.sourceCheckedAt) < 36 * 60 * 60 * 1000
    ? parsed.data.filter(inScope).map(team => ({
      id: Number(team.id), school: team.school, conference: team.conference,
      color: team.color, alternateColor: team.alternateColor, logos: team.logo ? [team.logo] : [],
      abbreviation: null, classification: team.classification ?? null, mascot: null,
    })) : null;
  const [teams, games] = await Promise.all([
    cachedTeams ?? getTeams(SEASON_YEAR, classifications),
    getGames(SEASON_YEAR, 'both', classifications),
  ]);
  if (!teams.length || !games.length) throw new Error('CFBD discovery returned no teams/games; retaining accepted data');
  return { teams, games, outOfScopeTeamIds, outOfScopeTeams };
}

export async function refreshSchedules(run: CacheRun, context?: Awaited<ReturnType<typeof loadGameContext>>) {
  const key = schedulesCacheKey(SEASON_YEAR);
  let loading = context ? Promise.resolve(context) : undefined;
  const load = () => (loading ??= loadGameContext());
  // The pick'em games come from the same discovery, so they cost no extra CFBD
  // requests, and a failure in one publication must not suppress the other.
  const results = await Promise.allSettled([
    refreshCache(key, run, async () => {
      const { teams, games, outOfScopeTeamIds } = await load();
      const previous = withoutOutOfScopeTeams(await readSchedulePolicyFacts(SEASON_YEAR), outOfScopeTeamIds);
      const next = buildTeamSchedules({ teams, games, weekForDate, regularSeasonLastWeek: REGULAR_SEASON_LAST_WEEK });
      assertScheduleCompleteness(previous, next);
      logStep('schedule candidate', { teams: next.length, sourceGames: games.length });
      return next;
    }),
    refreshCache(gamesCacheKey(SEASON_YEAR), run, async () => {
      const { teams, games } = await load();
      const next = buildPickGames({ teams, games, weekForDate });
      const accepted = await readPublishedCache<unknown>(gamesCacheKey(SEASON_YEAR));
      const problems = Array.isArray(accepted.data) ? pickGameRegressions(accepted.data as PickGame[], next) : [];
      if (problems.length) {
        throw new IncompleteSourceError(`Game discovery is incomplete; retaining accepted games (${problems.slice(0, 3).join('; ')})`);
      }
      logStep('pick games candidate', { games: next.length, playoff: next.filter(game => game.playoff).length });
      return next;
    }),
  ]);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

const LINES_SCHEMA: z.ZodType<Record<string, GameLine>> = z.record(
  z.string(), z.object({ spread: z.number(), overUnder: z.number().nullable() }),
);

/**
 * Betting lines for the games in the accepted `games-{year}` snapshot: two CFBD
 * requests (regular and postseason) however many games there are. A game that
 * has left the source's feed, as lines do after kickoff, keeps the last line.
 */
export async function refreshLines(run: CacheRun) {
  const published = await readPublishedCache<PickGame[]>(gamesCacheKey(SEASON_YEAR));
  const games = Array.isArray(published.data) ? published.data : [];
  if (!games.length) {
    logStep('no pick games cached yet; skipping lines');
    return;
  }
  const key = linesCacheKey(SEASON_YEAR);
  await refreshCache(key, run, async () => {
    const ids = new Set(games.map(game => game.id));
    const [regular, postseason] = await Promise.all([getLines(SEASON_YEAR, 'regular'), getLines(SEASON_YEAR, 'postseason')]);
    const fresh = buildGameLines([...regular, ...postseason], ids);
    const previous = LINES_SCHEMA.safeParse((await readPublishedCache<unknown>(key)).data);
    const kept = Object.fromEntries(Object.entries(previous.success ? previous.data : {}).filter(([id]) => ids.has(id)));
    const next = { ...kept, ...fresh };
    logStep('lines candidate', { games: ids.size, lines: Object.keys(next).length, fresh: Object.keys(fresh).length });
    return next;
  });
}

const SEED_FIELD_SCHEMA = z.array(z.object({
  seed: z.number(), id: z.string(), name: z.string(), logo: z.string().nullable(),
})).length(PLAYOFF_TEAMS);
const PLAYOFF_TEAM_SCHEMA = z.object({ id: z.string(), school: z.string(), logo: z.string().nullable() });

/**
 * Publishes the 12 playoff seeds once they can be established.
 *
 * Nothing is fetched until the four first-round games are on the schedule, and
 * once seeds are published they are final, so this costs one CFBD request per
 * run only during the few days the field is announced.
 */
export async function refreshPlayoff(run: CacheRun) {
  const key = playoffCacheKey(SEASON_YEAR);
  const existing = await readPublishedCache<unknown>(key);
  if (SEED_FIELD_SCHEMA.safeParse(existing.data).success) {
    logStep('playoff seeds already published');
    return;
  }
  const published = await readPublishedCache<PickGame[]>(gamesCacheKey(SEASON_YEAR));
  const games = Array.isArray(published.data) ? published.data : [];
  const firstRound = games.filter(game => game.playoff === 'first-round');
  if (firstRound.length !== 4) {
    logStep('playoff first round not scheduled yet', { firstRoundGames: firstRound.length });
    return;
  }
  const teams = new Map<string, PickTeam>();
  for (const game of games) {
    teams.set(game.home.id, game.home);
    teams.set(game.away.id, game.away);
  }
  const weeks = await getRankings(SEASON_YEAR);
  const committee = weeks
    .map(week => ({ week, poll: week.polls.find(poll => poll.poll === 'Playoff Committee Rankings') }))
    .filter((entry): entry is { week: typeof entry.week; poll: NonNullable<typeof entry.poll> } => !!entry.poll)
    .sort((a, b) => Number(b.week.seasonType === 'postseason') - Number(a.week.seasonType === 'postseason') || b.week.week - a.week.week)[0];
  const ranking = (committee?.poll.ranks ?? [])
    .filter(entry => entry.teamId !== null)
    .map(entry => ({ rank: entry.rank, teamId: String(entry.teamId) }));
  const missingByes = new Set(ranking.sort((a, b) => a.rank - b.rank).slice(0, 4)
    .map(entry => entry.teamId).filter(id => !teams.has(id)));
  if (missingByes.size > 0) {
    const directory = await readPublishedCache<unknown>(teamsCacheKey(SEASON_YEAR));
    for (const row of Array.isArray(directory.data) ? directory.data : []) {
      const team = PLAYOFF_TEAM_SCHEMA.safeParse(row);
      if (team.success && missingByes.has(team.data.id)) {
        const { id, school, logo } = team.data;
        teams.set(id, { id, name: school, logo });
      }
    }
  }
  const seeds = deriveSeeds(ranking, firstRound, teams);
  if (!seeds) {
    logStep('playoff seeds not derivable from the latest committee ranking', { week: committee?.week.week ?? null });
    return;
  }
  // Picks are stored against these seeds and they are final once published, so
  // only a field seen again well after it first appeared is accepted: a poll
  // that predates the committee's final release would otherwise stick.
  const candidateKey = playoffCandidateCacheKey(SEASON_YEAR);
  const stored = SEED_CANDIDATE_SCHEMA.safeParse((await readPublishedCache<unknown>(candidateKey)).data);
  const observation = observeSeedCandidate(stored.success ? stored.data : null, seeds, new Date());
  if (observation.changed) await refreshCache(candidateKey, run, async () => observation.candidate);
  if (!observation.confirmed) {
    logStep('playoff seeds await confirmation', { firstSeenAt: observation.candidate.firstSeenAt });
    return;
  }
  await refreshCache(key, run, async () => seeds);
}

const SEED_CANDIDATE_SCHEMA: z.ZodType<SeedCandidate> = z.object({ fingerprint: z.string(), firstSeenAt: z.string() });

export async function refreshLiveWeeks(
  run: CacheRun, games: CfbdGame[], now: Date, sweep: boolean, forcedWeek?: number,
  outOfScopeTeams: ReadonlySet<string> = new Set(),
) {
  // Current play must not wait behind a slow historical correction endpoint.
  const weeks = refreshWeeks(games, now, sweep, forcedWeek).sort((a, b) => b - a);
  logStep('live refresh scope', { weeks, sweep, forcedWeek });
  const limit = pLimit(3);
  const requests = new Map<string, Promise<{ data: CfbdGamePlayers[] } | { error: unknown }>>();
  let playerContext: Promise<{ players: PlayerIdentity[]; idByAthlete: Map<string, string> }> | undefined;
  const failures: number[] = [];
  for (const week of weeks) {
    try {
      await refreshCache(liveStatsCacheKey(SEASON_YEAR, week), run, async () => {
        playerContext ??= readPlayerIdentities(SEASON_YEAR).then(players => {
          if (!players?.length) throw new Error('No cached player pool; live refresh cannot safely map athlete IDs');
          return { players, idByAthlete: new Map(players.map(player => [player.id.split('_').pop()!, player.id])) };
        });
        const pool = await playerContext;
        // Teams this run no longer fetches have no box scores to check or
        // score, so outside their one eligible week they leave the live check
        // instead of being held or reported missing.
        const narrowed = outOfScopeTeams.size > 0 && !isFcsWeek(week);
        const players = narrowed ? pool.players.filter(player => !outOfScopeTeams.has(player.team)) : pool.players;
        const idByAthlete = narrowed ? new Map(players.map(player => [player.id.split('_').pop()!, player.id])) : pool.idByAthlete;
        const weekGames = games.filter(game => {
          const kickoff = effectiveKickoff(game);
          return kickoff !== null && weekForDate(kickoff) === week;
        });
        const pairs = new Map(weekGames.map(game => [`${game.seasonType}:${game.week}`, game]));
        for (const [pair, game] of pairs) if (!requests.has(pair)) {
          requests.set(pair, limit(() => getGamePlayerStats(SEASON_YEAR, game.week, game.seasonType, includedClassifications()))
            .then(data => ({ data }), error => ({ error })));
        }
        // A box-score source that fails for one CFBD week must not discard the
        // ones that succeeded. Games left without a box are held at their last
        // accepted stat lines below, exactly as a lagging source is, so the
        // rest of the week still publishes fresh scores.
        const boxes: CfbdGamePlayers[] = [];
        const unreachable: string[] = [];
        for (const pair of pairs.keys()) {
          const result = await requests.get(pair)!;
          if ('error' in result) {
            unreachable.push(pair);
            console.error(`Box scores for ${pair} are unreachable; its games stay held`, result.error);
            continue;
          }
          boxes.push(...result.data);
        }
        if (pairs.size && unreachable.length === pairs.size) {
          throw new Error(`No box-score source could be reached for week ${week}`);
        }
        const uniqueBoxes = [...new Map(boxes.map(box => [box.id, box])).values()];
        const accepted = await readCache<AcceptedLiveSnapshot>(liveStatsCacheKey(SEASON_YEAR, week));
        const previous = narrowed ? withoutOutOfScopeStats(accepted, outOfScopeTeams, pool.players) : accepted;
        const observedAt = new Date();
        const { stats, holds } = buildAcceptedLiveStats({
          games: weekGames, boxes: uniqueBoxes, previous, players, idByAthlete, week, now: observedAt,
        });
        if (holds.length) logStep('live teams held at last accepted stats', { week, holds });
        const statuses = buildGameStatuses(weekGames, week, observedAt);
        // A held team has no verified box score, so its players must not be
        // read as having scored zero. Publishing the names lets the client tell
        // "recorded nothing" apart from "nothing recorded yet".
        const pendingTeams = [...new Set(holds.map(hold => hold.team))].sort();
        logStep('live candidate', { week, players: stats.length, games: statuses.length, pendingTeams, unreachable });
        return { week, updatedAt: observedAt.toISOString(), stats, games: statuses, pendingTeams };
      });
    } catch (error) {
      failures.push(week);
      console.error(`Live week ${week} refresh failed; keeping its last accepted snapshot`, error);
    }
  }
  if (failures.length) throw new Error(`Live weeks could not be refreshed: ${failures.join(', ')}`);
}
