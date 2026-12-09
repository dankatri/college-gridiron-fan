import { scoreGamePicks, type PickGameFacts, type PickSide } from '../lib/game-picks';
import {
  actualBracketMatchups, bracketLockTime, completionBonus, finalScoreDistance, playoffResults, scoreBracket, scoreLatePicks,
  type BracketPicks, type FinalScore, type LateBracketPicks, type PlayoffSeed,
} from '../lib/playoff-bracket';

export interface PickMember {
  userId: string;
  username: string;
  avatarUrl: string | null;
}

export interface MemberBracket {
  picks: BracketPicks;
  finalScore: FinalScore | null;
  latePicks?: LateBracketPicks;
  savedAt?: Date;
}

export interface PickStanding extends PickMember {
  rank: number;
  totalPoints: number;
  gamePoints: number;
  gamesDecided: number;
  bracketPoints: number;
  /** Tie-breaker: lower is closer to the real final score. Null until the final is played. */
  finalScoreDistance: number | null;
  weeklyPoints: Record<number, number>;
}

/**
 * Standings for the game-pick phase: a point per correct game winner plus the
 * bracket's round-weighted points. Ties on points are broken by how close the
 * predicted final score was; members who gave none, or while the final is
 * still unplayed, sort after those who did and then share the rank.
 */
export function computePickStandings(input: {
  members: readonly PickMember[];
  picksByUser: ReadonlyMap<string, Readonly<Record<string, PickSide>>>;
  bracketByUser: ReadonlyMap<string, MemberBracket>;
  games: readonly PickGameFacts[];
  seeds: readonly PlayoffSeed[];
}): PickStanding[] {
  const results = playoffResults(input.games, input.seeds);
  const lock = bracketLockTime(input.games);
  const matchups = actualBracketMatchups(input.games, input.seeds);
  const standings = input.members.map(member => {
    const picks = input.picksByUser.get(member.userId) ?? {};
    const weeklyPoints: Record<number, number> = {};
    let gamePoints = 0;
    let gamesDecided = 0;
    const weeks = new Set(input.games.filter(game => game.playoff === null).map(game => game.week));
    for (const week of weeks) {
      const score = scoreGamePicks(picks, input.games.filter(game => game.week === week));
      if (score.decided > 0) weeklyPoints[week] = score.correct;
      gamePoints += score.correct;
      gamesDecided += score.decided;
    }
    const bracket = input.bracketByUser.get(member.userId);
    const bracketPoints = bracket
      ? scoreBracket(bracket.picks, results).points
        + scoreLatePicks(bracket.picks, bracket.latePicks ?? {}, matchups, input.seeds)
        + completionBonus(bracket.picks, bracket.savedAt ?? null, lock)
      : 0;
    return {
      ...member, rank: 0, gamePoints, gamesDecided, bracketPoints, weeklyPoints,
      totalPoints: gamePoints + bracketPoints,
      finalScoreDistance: finalScoreDistance(bracket?.finalScore ?? null, results.finalScore),
    };
  });
  standings.sort((a, b) =>
    b.totalPoints - a.totalPoints
    || (a.finalScoreDistance === b.finalScoreDistance ? 0 : a.finalScoreDistance === null ? 1 : b.finalScoreDistance === null ? -1 : a.finalScoreDistance - b.finalScoreDistance)
    || a.username.localeCompare(b.username));
  standings.forEach((entry, index) => {
    const previous = standings[index - 1];
    const tied = previous && previous.totalPoints === entry.totalPoints
      && previous.finalScoreDistance === entry.finalScoreDistance;
    entry.rank = tied ? previous.rank : index + 1;
  });
  return standings;
}
