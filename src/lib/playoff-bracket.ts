/**
 * The 12-team College Football Playoff bracket.
 *
 * Seeds 1-4 have byes. The first round plays 5v12, 6v11, 7v10 and 8v9, and the
 * quarterfinals give each bye team the winner of the pairing that mirrors it.
 * Picks are stored as seeds, never team names, so a bracket survives a team
 * being renamed or its logo changing.
 */
import { winnerSide, type PickGame, type PickGameFacts, type PickTeam, type PlayoffRound } from './game-picks';

export const PLAYOFF_TEAMS = 12;

export interface PlayoffSeed extends PickTeam {
  seed: number;
}

export type SlotId =
  | 'r1-0' | 'r1-1' | 'r1-2' | 'r1-3'
  | 'qf-0' | 'qf-1' | 'qf-2' | 'qf-3'
  | 'sf-0' | 'sf-1' | 'final';

export type BracketPicks = Partial<Record<SlotId, number>>;

type Source = { seed: number } | { winnerOf: SlotId };

export interface BracketSlot {
  id: SlotId;
  round: PlayoffRound;
  a: Source;
  b: Source;
}

export const BRACKET_SLOTS: readonly BracketSlot[] = [
  { id: 'r1-0', round: 'first-round', a: { seed: 5 }, b: { seed: 12 } },
  { id: 'r1-1', round: 'first-round', a: { seed: 6 }, b: { seed: 11 } },
  { id: 'r1-2', round: 'first-round', a: { seed: 7 }, b: { seed: 10 } },
  { id: 'r1-3', round: 'first-round', a: { seed: 8 }, b: { seed: 9 } },
  { id: 'qf-0', round: 'quarterfinal', a: { seed: 1 }, b: { winnerOf: 'r1-3' } },
  { id: 'qf-1', round: 'quarterfinal', a: { seed: 4 }, b: { winnerOf: 'r1-0' } },
  { id: 'qf-2', round: 'quarterfinal', a: { seed: 2 }, b: { winnerOf: 'r1-2' } },
  { id: 'qf-3', round: 'quarterfinal', a: { seed: 3 }, b: { winnerOf: 'r1-1' } },
  { id: 'sf-0', round: 'semifinal', a: { winnerOf: 'qf-0' }, b: { winnerOf: 'qf-1' } },
  { id: 'sf-1', round: 'semifinal', a: { winnerOf: 'qf-2' }, b: { winnerOf: 'qf-3' } },
  { id: 'final', round: 'final', a: { winnerOf: 'sf-0' }, b: { winnerOf: 'sf-1' } },
];

export const SLOT_IDS = BRACKET_SLOTS.map(slot => slot.id);
export const isSlotId = (value: string): value is SlotId => (SLOT_IDS as string[]).includes(value);

export const ROUND_LABELS: Record<PlayoffRound, string> = {
  'first-round': 'First Round',
  quarterfinal: 'Quarterfinals',
  semifinal: 'Semifinals',
  final: 'National Championship',
};

/** Points per correct pick: later rounds are harder to call, so they pay more. */
export const ROUND_POINTS: Record<PlayoffRound, number> = {
  'first-round': 1,
  quarterfinal: 2,
  semifinal: 4,
  final: 8,
};

export const MAX_BRACKET_POINTS = BRACKET_SLOTS.reduce((total, slot) => total + ROUND_POINTS[slot.round], 0);
export const BRACKET_COMPLETION_BONUS = 4;

export type LateBracketPicks = Partial<Record<SlotId, { gameId: string; seed: number }>>;

/** The first-round pairs, as [higher seed, lower seed]. */
export const FIRST_ROUND_PAIRS: readonly (readonly [number, number])[] = [[5, 12], [6, 11], [7, 10], [8, 9]];

export function resolveSource(source: Source, picks: BracketPicks): number | null {
  return 'seed' in source ? source.seed : picks[source.winnerOf] ?? null;
}

/** The two seeds a slot would play, given the picks made in earlier rounds. */
export function slotMatchup(slot: BracketSlot, picks: BracketPicks): [number | null, number | null] {
  return [resolveSource(slot.a, picks), resolveSource(slot.b, picks)];
}

export interface BracketValidation {
  ok: boolean;
  error?: string;
  /** The picks as validated: only numeric picks for known slots. */
  picks?: BracketPicks;
}

export function validateBracketPicks(picks: Readonly<Record<string, unknown>>): BracketValidation {
  for (const key of Object.keys(picks)) {
    if (!isSlotId(key)) return { ok: false, error: `Unknown bracket slot ${key}` };
  }
  const typed: BracketPicks = {};
  for (const slot of BRACKET_SLOTS) {
    const pick = picks[slot.id];
    if (pick === undefined || pick === null) continue;
    if (typeof pick !== 'number' || !Number.isInteger(pick)) return { ok: false, error: `Invalid pick for ${slot.id}` };
    const [a, b] = slotMatchup(slot, typed);
    if (pick !== a && pick !== b) return { ok: false, error: `${slot.id} must be won by a team that reaches it` };
    typed[slot.id] = pick;
  }
  return { ok: true, picks: typed };
}

/**
 * Removes any pick that no longer follows from the earlier rounds. Changing an
 * early pick has to invalidate the later ones that depended on it.
 */
export function pruneBracketPicks(picks: BracketPicks): BracketPicks {
  const pruned: BracketPicks = {};
  for (const slot of BRACKET_SLOTS) {
    const pick = picks[slot.id];
    if (pick === undefined) continue;
    const [a, b] = slotMatchup(slot, pruned);
    if (pick === a || pick === b) pruned[slot.id] = pick;
  }
  return pruned;
}

export function isBracketComplete(picks: BracketPicks): boolean {
  return BRACKET_SLOTS.every(slot => picks[slot.id] !== undefined);
}

/** Match real games to bracket slots only once both participants are known. */
export function actualBracketMatchups(games: readonly PickGameFacts[], seeds: readonly PlayoffSeed[]) {
  const teamBySeed = new Map(seeds.map(team => [team.seed, team.id]));
  const winners: BracketPicks = {};
  const matchups = new Map<SlotId, { game: PickGameFacts; teams: [number, number] }>();
  for (const slot of BRACKET_SLOTS) {
    const [a, b] = slotMatchup(slot, winners);
    if (a === null || b === null) continue;
    const idA = teamBySeed.get(a);
    const idB = teamBySeed.get(b);
    if (!idA || !idB || idA === idB) continue;
    const matched = games.filter(game => game.playoff === slot.round && (
      (game.homeId === idA && game.awayId === idB) || (game.homeId === idB && game.awayId === idA)
    ));
    if (matched.length !== 1) continue;
    const game = matched[0];
    matchups.set(slot.id, { game, teams: [a, b] });
    const winner = winnerSide(game);
    if (winner) winners[slot.id] = (winner === 'home' ? game.homeId : game.awayId) === idA ? a : b;
  }
  return matchups;
}

export function canPickLate(original: number | undefined, matchup: { teams: readonly number[] }): boolean {
  return original === undefined || !matchup.teams.includes(original);
}

export function completionBonus(picks: BracketPicks, savedAt: Date | null, lock: Date | null): number {
  return savedAt && lock && savedAt < lock && isBracketComplete(picks) ? BRACKET_COMPLETION_BONUS : 0;
}

export function scoreLatePicks(original: BracketPicks, picks: LateBracketPicks, matchups: ReturnType<typeof actualBracketMatchups>, seeds: readonly PlayoffSeed[]): number {
  const seedByTeam = new Map(seeds.map(team => [team.id, team.seed]));
  let points = 0;
  for (const [slot, matchup] of matchups) {
    if (!canPickLate(original[slot], matchup)) continue;
    const { game } = matchup;
    const pick = picks[slot];
    const winner = winnerSide(game);
    if (pick?.gameId === game.id && winner && game.playoff && pick.seed === seedByTeam.get(winner === 'home' ? game.homeId : game.awayId)) {
      points += ROUND_POINTS[game.playoff] / 2;
    }
  }
  return points;
}

export interface FinalScore {
  winnerScore: number;
  loserScore: number;
}

export function validateFinalScore(score: unknown): score is FinalScore {
  if (!score || typeof score !== 'object') return false;
  const { winnerScore, loserScore } = score as Record<string, unknown>;
  return typeof winnerScore === 'number' && typeof loserScore === 'number'
    && Number.isInteger(winnerScore) && Number.isInteger(loserScore)
    && loserScore >= 0 && winnerScore <= 150 && winnerScore > loserScore;
}

export interface PlayoffResults {
  /** Seeds that have won a game in each round so far. */
  winners: Record<PlayoffRound, Set<number>>;
  finalScore: FinalScore | null;
}

/**
 * Reads the actual results off the playoff games. A pick counts if that team
 * won a game in the round the slot belongs to, whichever opponent it beat, so a
 * wrong call earlier in the bracket does not erase credit for a team that still
 * goes on to win.
 */
export function playoffResults(games: readonly PickGameFacts[], seeds: readonly PlayoffSeed[]): PlayoffResults {
  const seedByTeam = new Map(seeds.map(seed => [seed.id, seed.seed]));
  const winners: PlayoffResults['winners'] = {
    'first-round': new Set(), quarterfinal: new Set(), semifinal: new Set(), final: new Set(),
  };
  let finalScore: FinalScore | null = null;
  for (const game of games) {
    if (game.playoff === null || !game.completed || game.homePoints === null || game.awayPoints === null) continue;
    if (game.homePoints === game.awayPoints) continue;
    const homeWon = game.homePoints > game.awayPoints;
    const winner = seedByTeam.get(homeWon ? game.homeId : game.awayId);
    if (winner !== undefined) winners[game.playoff].add(winner);
    if (game.playoff === 'final') {
      finalScore = {
        winnerScore: Math.max(game.homePoints, game.awayPoints),
        loserScore: Math.min(game.homePoints, game.awayPoints),
      };
    }
  }
  return { winners, finalScore };
}

export interface BracketScore {
  points: number;
  correct: number;
  /** Rounds whose games have all been played. */
  decidedRounds: PlayoffRound[];
}

export function scoreBracket(picks: BracketPicks, results: PlayoffResults): BracketScore {
  let points = 0;
  let correct = 0;
  for (const slot of BRACKET_SLOTS) {
    const pick = picks[slot.id];
    if (pick !== undefined && results.winners[slot.round].has(pick)) {
      points += ROUND_POINTS[slot.round];
      correct += 1;
    }
  }
  const decidedRounds = (Object.keys(results.winners) as PlayoffRound[]).filter(round => {
    const needed = BRACKET_SLOTS.filter(slot => slot.round === round).length;
    return results.winners[round].size >= needed;
  });
  return { points, correct, decidedRounds };
}

/** How far a member's predicted final was from the real one; lower is better. */
export function finalScoreDistance(predicted: FinalScore | null, actual: FinalScore | null): number | null {
  if (!predicted || !actual) return null;
  return Math.abs(predicted.winnerScore - actual.winnerScore) + Math.abs(predicted.loserScore - actual.loserScore);
}

/** The bracket locks when the first playoff game kicks off. */
export function bracketLockTime(games: readonly Pick<PickGame, 'kickoff' | 'playoff'>[]): Date | null {
  const kickoffs = games
    .filter(game => game.playoff !== null)
    .map(game => Date.parse(game.kickoff))
    .filter(time => !Number.isNaN(time));
  return kickoffs.length ? new Date(Math.min(...kickoffs)) : null;
}

export function isBracketLocked(games: readonly Pick<PickGame, 'kickoff' | 'playoff'>[], now: Date): boolean {
  const lock = bracketLockTime(games);
  return lock !== null && now >= lock;
}

export interface RankingEntry {
  rank: number;
  teamId: string;
}

/**
 * Works out seeds 1-12 from the committee ranking and the announced first-round
 * games. The ranking alone cannot say who is in the field (automatic qualifiers
 * can be unranked), and the games alone cannot order the byes, so the two are
 * cross-checked: the field is the eight first-round teams plus the four
 * best-ranked teams outside them. Ranked teams establish the order; each
 * higher first-round seed's announced opponent establishes its paired lower
 * seed. The result is only accepted if it reproduces the real first-round
 * pairings with the higher seed at home. Anything else returns null rather
 * than publishing a bracket members would fill in against the wrong matchups.
 */
export function deriveSeeds(
  ranking: readonly RankingEntry[],
  firstRoundGames: readonly Pick<PickGame, 'home' | 'away'>[],
  teams: ReadonlyMap<string, PickTeam>,
): PlayoffSeed[] | null {
  if (firstRoundGames.length !== 4) return null;
  const firstRoundIds = new Set(firstRoundGames.flatMap(game => [game.home.id, game.away.id]));
  if (firstRoundIds.size !== 8) return null;
  const ordered = [...ranking].sort((a, b) => a.rank - b.rank);
  const byes = ordered.slice(0, 4);
  if (byes.length !== 4 || byes.some(entry => firstRoundIds.has(entry.teamId))) return null;
  const field = new Set([...firstRoundIds, ...byes.map(entry => entry.teamId)]);
  if ([...field].some(id => !teams.has(id))) return null;

  const rankedFirstRound = ordered.filter(entry => firstRoundIds.has(entry.teamId));
  const higherSeeds = rankedFirstRound.slice(0, 4);
  if (higherSeeds.length !== 4) return null;

  const seedByTeam = new Map(byes.map((entry, index) => [entry.teamId, index + 1]));
  higherSeeds.forEach((entry, index) => seedByTeam.set(entry.teamId, index + 5));
  for (const [index, entry] of higherSeeds.entries()) {
    const game = firstRoundGames.find(item => item.home.id === entry.teamId || item.away.id === entry.teamId);
    if (!game) return null;
    const opponentId = game.home.id === entry.teamId ? game.away.id : game.home.id;
    if (seedByTeam.has(opponentId)) return null;
    seedByTeam.set(opponentId, 12 - index);
  }
  if (seedByTeam.size !== PLAYOFF_TEAMS) return null;

  const seeds = [...seedByTeam].map(([id, seed]) => ({ seed, ...teams.get(id)! }))
    .sort((a, b) => a.seed - b.seed);
  const seedOf = new Map(seeds.map(entry => [entry.id, entry.seed]));
  const matches = FIRST_ROUND_PAIRS.every(([high, low]) => firstRoundGames.some(game =>
    seedOf.get(game.home.id) === high && seedOf.get(game.away.id) === low));
  return matches ? seeds : null;
}

/**
 * Seeds are final once published and members' picks are stored against them, so
 * a poll that predates the committee's final release must never be published.
 * The source gives no release date, so a field is only accepted once the same
 * seed order has been observed again at least this long after it first appeared.
 */
export const SEED_CONFIRMATION_MS = 12 * 60 * 60 * 1000;

export interface SeedCandidate {
  fingerprint: string;
  firstSeenAt: string;
}

export const seedFingerprint = (seeds: readonly Pick<PlayoffSeed, 'id'>[]) => seeds.map(seed => seed.id).join(',');

export function observeSeedCandidate(
  previous: SeedCandidate | null,
  seeds: readonly Pick<PlayoffSeed, 'id'>[],
  now: Date,
): { candidate: SeedCandidate; confirmed: boolean; changed: boolean } {
  const fingerprint = seedFingerprint(seeds);
  if (previous && previous.fingerprint === fingerprint) {
    return {
      candidate: previous,
      confirmed: now.getTime() - Date.parse(previous.firstSeenAt) >= SEED_CONFIRMATION_MS,
      changed: false,
    };
  }
  return { candidate: { fingerprint, firstSeenAt: now.toISOString() }, confirmed: false, changed: true };
}
