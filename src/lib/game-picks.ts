/**
 * From week 14 the pick'em is about games, not players: members choose the
 * winner of each game. Playoff games are not part of the weekly list; they are
 * picked once, up front, as a bracket (see playoff-bracket.ts).
 */

import { REGULAR_SEASON_LAST_WEEK, weekBoundary } from './season-config';

export const GAME_PICK_START_WEEK = 14;

export type PlayoffRound = 'first-round' | 'quarterfinal' | 'semifinal' | 'final';
export type PickSide = 'home' | 'away';

export interface PickTeam {
  id: string;
  name: string;
  logo: string | null;
}

/** Betting line from the home team's side: negative means the home team is favoured. */
export interface GameLine {
  spread: number;
  overUnder: number | null;
}

/** One FBS-vs-FBS game as published in the `games-{year}` cache. */
export interface PickGame {
  id: string;
  week: number;
  kickoff: string;
  kickoffTbd: boolean;
  home: PickTeam;
  away: PickTeam;
  homePoints: number | null;
  awayPoints: number | null;
  completed: boolean;
  neutralSite: boolean;
  playoff: PlayoffRound | null;
  eventName?: string | null;
  /** Attached by /api/games from the `lines-{year}` cache; absent until a line is posted. */
  line?: GameLine | null;
}

/** What the server needs to lock and score picks, without names or logos. */
export type PickGameFacts = Pick<PickGame, 'id' | 'week' | 'kickoff' | 'completed' | 'homePoints' | 'awayPoints' | 'playoff'> & {
  homeId: string;
  awayId: string;
};

export const toFacts = (game: PickGame): PickGameFacts => ({
  id: game.id, week: game.week, kickoff: game.kickoff, completed: game.completed,
  homePoints: game.homePoints, awayPoints: game.awayPoints, playoff: game.playoff,
  homeId: game.home.id, awayId: game.away.id,
});

/** A team's side of the spread, e.g. "-7.5", "+7.5" or "PK"; null when there is no line. */
export function spreadLabel(line: GameLine | null | undefined, side: PickSide): string | null {
  if (!line) return null;
  const value = side === 'home' ? line.spread : -line.spread;
  if (value === 0) return 'PK';
  return `${value > 0 ? '+' : '-'}${Math.abs(value)}`;
}

export const isGamePickWeek = (week: number) => week >= GAME_PICK_START_WEEK;

/** Championship-week games leave the list once that week closes; bowls stay. */
export const postseasonPickGames = (games: readonly PickGame[], now = new Date()) =>
  games.filter(game => {
    if (!isGamePickWeek(game.week) || game.playoff !== null) return false;
    if (game.week > REGULAR_SEASON_LAST_WEEK) return true;
    const closes = weekBoundary(game.week + 1);
    return closes === undefined || now < closes;
  })
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id));

/** Games a member picks one by one; playoff games belong to the bracket. */
export const weeklyPickGames = (games: readonly PickGame[], week: number) =>
  games
    .filter(game => game.week === week && game.playoff === null)
    .sort((a, b) => a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id));

/** Per game, like player locks: a pick settles when its own game kicks off. */
export function isGameLocked(game: Pick<PickGame, 'kickoff' | 'completed'>, now: Date): boolean {
  if (game.completed) return true;
  const kickoff = Date.parse(game.kickoff);
  return Number.isNaN(kickoff) || now.getTime() >= kickoff;
}

export function winnerSide(game: Pick<PickGame, 'completed' | 'homePoints' | 'awayPoints'>): PickSide | null {
  if (!game.completed || game.homePoints === null || game.awayPoints === null) return null;
  if (game.homePoints === game.awayPoints) return null;
  return game.homePoints > game.awayPoints ? 'home' : 'away';
}

export interface GamePickScore {
  correct: number;
  decided: number;
}

/** One point per correct winner; undecided games count for nothing yet. */
export function scoreGamePicks(
  picks: Readonly<Record<string, PickSide>>,
  games: readonly Pick<PickGame, 'id' | 'completed' | 'homePoints' | 'awayPoints' | 'playoff'>[],
): GamePickScore {
  let correct = 0;
  let decided = 0;
  for (const game of games) {
    if (game.playoff !== null) continue;
    const winner = winnerSide(game);
    const pick = picks[game.id];
    if (winner === null || pick === undefined) continue;
    decided += 1;
    if (pick === winner) correct += 1;
  }
  return { correct, decided };
}

export function parsePickSide(value: unknown): PickSide | null {
  return value === 'home' || value === 'away' ? value : null;
}
