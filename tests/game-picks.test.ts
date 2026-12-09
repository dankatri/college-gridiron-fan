import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isGameLocked, isGamePickWeek, postseasonPickGames, scoreGamePicks, spreadLabel, toFacts, weeklyPickGames, winnerSide, type PickGame, type PickTeam,
} from '../src/lib/game-picks';
import { computePickStandings } from '../src/server/pick-standings';
import { buildGameLines, buildPickGames, pickGameRegressions } from '../src/server/cfbd-transform';
import { bowlLogo } from '../src/lib/bowl-branding';
import type { CfbdGame, CfbdGameLines, CfbdTeam } from '../src/server/cfbd';
import {
  actualBracketMatchups, bracketLockTime, BRACKET_SLOTS, canPickLate, completionBonus, deriveSeeds, finalScoreDistance, isBracketComplete, MAX_BRACKET_POINTS,
  observeSeedCandidate, SEED_CONFIRMATION_MS,
  playoffResults, pruneBracketPicks, scoreBracket, slotMatchup, validateBracketPicks, validateFinalScore,
  type BracketPicks, type PlayoffSeed,
} from '../src/lib/playoff-bracket';

const team = (id: string): PickTeam => ({ id, name: `Team ${id}`, logo: null });
const game = (overrides: Partial<PickGame> & { id: string }): PickGame => ({
  week: 14, kickoff: '2026-12-05T17:00:00.000Z', kickoffTbd: false, home: team('1'), away: team('2'),
  homePoints: null, awayPoints: null, completed: false, neutralSite: false, playoff: null, ...overrides,
});
const seeds: PlayoffSeed[] = Array.from({ length: 12 }, (_, index) => ({ seed: index + 1, ...team(String(index + 1)) }));

test('picking games starts in week 14 and not before', () => {
  assert.equal(isGamePickWeek(13), false);
  assert.equal(isGamePickWeek(14), true);
  assert.equal(isGamePickWeek(18), true);
});

test('the weekly list is that week\'s non-playoff games in kickoff order', () => {
  const list = weeklyPickGames([
    game({ id: 'late', kickoff: '2026-11-28T23:00:00.000Z' }),
    game({ id: 'early', kickoff: '2026-11-28T16:00:00.000Z' }),
    game({ id: 'cfp', playoff: 'first-round' }),
    game({ id: 'other-week', week: 15 }),
  ], 14);
  assert.deepEqual(list.map(item => item.id), ['early', 'late']);
});

test('championship-week games leave the bowls list once the week closes, bowls and playoff stay where they belong', () => {
  const games = [
    game({ id: 'ccg', week: 14, kickoff: '2026-12-06T01:00:00.000Z', completed: true, homePoints: 31, awayPoints: 24 }),
    game({ id: 'bowl', week: 15, kickoff: '2026-12-19T18:00:00.000Z' }),
    game({ id: 'cfp', week: 15, playoff: 'first-round' }),
    game({ id: 'rivalry', week: 13 }),
  ];
  const ids = (now: string) => postseasonPickGames(games, new Date(now)).map(item => item.id);
  assert.deepEqual(ids('2026-12-09T05:59:59.999Z'), ['ccg', 'bowl']);
  assert.deepEqual(ids('2026-12-09T06:00:00.000Z'), ['bowl']);
});

test('a game locks at its own kickoff, not with the rest of the week', () => {
  const kickoff = '2026-11-28T17:00:00.000Z';
  assert.equal(isGameLocked({ kickoff, completed: false }, new Date('2026-11-28T16:59:59.000Z')), false);
  assert.equal(isGameLocked({ kickoff, completed: false }, new Date(kickoff)), true);
  assert.equal(isGameLocked({ kickoff: 'garbage', completed: false }, new Date(0)), true);
});

test('game picks score one point per correct winner and ignore undecided games', () => {
  const games = [
    game({ id: 'a', completed: true, homePoints: 31, awayPoints: 17 }),
    game({ id: 'b', completed: true, homePoints: 10, awayPoints: 24 }),
    game({ id: 'c' }),
    game({ id: 'cfp', completed: true, homePoints: 1, awayPoints: 0, playoff: 'final' }),
  ];
  assert.equal(winnerSide(games[0]), 'home');
  assert.equal(winnerSide(games[2]), null);
  assert.deepEqual(scoreGamePicks({ a: 'home', b: 'home', c: 'home', cfp: 'home' }, games), { correct: 1, decided: 2 });
});

test('the bracket feeds winners forward as the 12-team playoff does', () => {
  const slot = (id: string) => BRACKET_SLOTS.find(item => item.id === id)!;
  assert.deepEqual(slotMatchup(slot('r1-0'), {}), [5, 12]);
  assert.deepEqual(slotMatchup(slot('qf-0'), { 'r1-3': 9 }), [1, 9]);
  assert.deepEqual(slotMatchup(slot('qf-1'), { 'r1-0': 5 }), [4, 5]);
  assert.deepEqual(slotMatchup(slot('qf-2'), {}), [2, null]);
  assert.deepEqual(slotMatchup(slot('sf-0'), { 'qf-0': 1, 'qf-1': 4 }), [1, 4]);
  assert.deepEqual(slotMatchup(slot('sf-1'), { 'qf-2': 7, 'qf-3': 3 }), [7, 3]);
  assert.equal(MAX_BRACKET_POINTS, 4 * 1 + 4 * 2 + 2 * 4 + 8);
});

const chalk: BracketPicks = {
  'r1-0': 5, 'r1-1': 6, 'r1-2': 7, 'r1-3': 8,
  'qf-0': 1, 'qf-1': 4, 'qf-2': 2, 'qf-3': 3,
  'sf-0': 1, 'sf-1': 2, final: 1,
};

test('a pick must be a team that actually reaches the slot', () => {
  assert.equal(validateBracketPicks(chalk).ok, true);
  assert.equal(isBracketComplete(chalk), true);
  assert.equal(validateBracketPicks({ 'r1-0': 6 }).ok, false);
  assert.equal(validateBracketPicks({ 'qf-0': 8 }).ok, false);
  assert.equal(validateBracketPicks({ 'r1-3': 8, 'qf-0': 8 }).ok, true);
  assert.equal(validateBracketPicks({ 'r1-3': 8, 'qf-0': 2 }).ok, false);
  assert.equal(validateBracketPicks({ nonsense: 1 }).ok, false);
  assert.equal(validateBracketPicks({ 'r1-0': '5' }).ok, false);
});

test('changing an early pick drops the later picks that depended on it', () => {
  const upset: BracketPicks = { 'r1-3': 9, 'qf-0': 9, 'sf-0': 9, final: 9 };
  assert.deepEqual(pruneBracketPicks(upset), upset);
  const changed = pruneBracketPicks({ ...upset, 'r1-3': 8 });
  assert.deepEqual(changed, { 'r1-3': 8 });
  assert.equal(pruneBracketPicks({ ...chalk, 'r1-3': 9 })['qf-0'], 1);
});

function cfp(id: string, playoff: PickGame['playoff'], home: number, away: number, homePoints: number, awayPoints: number): PickGame {
  return game({ id, playoff, home: team(String(home)), away: team(String(away)), homePoints, awayPoints, completed: true });
}

test('late picks follow confirmed winners rather than the predicted bracket', () => {
  const first = cfp('first', 'first-round', 8, 9, 10, 20);
  const quarter = cfp('quarter', 'quarterfinal', 9, 1, 21, 17);
  const matches = actualBracketMatchups([quarter, first].map(toFacts), seeds);
  const matchup = matches.get('qf-0')!;
  assert.equal(matchup.game.id, quarter.id);
  assert.deepEqual(matchup.teams, [1, 9]);
  assert.equal(canPickLate(8, matchup), true);
  assert.equal(canPickLate(undefined, matchup), true);
  assert.equal(canPickLate(1, matchup), false);
  assert.equal(actualBracketMatchups([quarter, { ...first, completed: false }].map(toFacts), seeds).has('qf-0'), false);
});

test('standings score eligible late wins at half value and award the saved completion bonus independently', () => {
  const kickoff = '2026-12-19T01:00:00.000Z';
  const games = [
    { ...cfp('first', 'first-round', 8, 9, 10, 20), kickoff },
    { ...cfp('quarter', 'quarterfinal', 1, 9, 17, 21), kickoff: '2026-12-31T01:00:00.000Z' },
  ].map(toFacts);
  const savedAt = new Date(Date.parse(kickoff) - 1);
  const original = { ...chalk, 'qf-0': 8, 'sf-0': 8, final: 8 } satisfies BracketPicks;
  assert.equal(completionBonus(original, new Date(kickoff), new Date(kickoff)), 0);
  assert.equal(completionBonus(original, savedAt, bracketLockTime(games)), 4);
  const standings = computePickStandings({
    members: ['complete', 'blank', 'wrong'].map(userId => ({ userId, username: userId, avatarUrl: null })),
    picksByUser: new Map(),
    bracketByUser: new Map([
      ['complete', { picks: original, savedAt, finalScore: null, latePicks: { 'qf-0': { gameId: 'quarter', seed: 9 } } }],
      ['blank', { picks: {}, savedAt, finalScore: null, latePicks: { 'r1-3': { gameId: 'first', seed: 9 } } }],
      ['wrong', { picks: {}, savedAt, finalScore: null, latePicks: { 'r1-3': { gameId: 'first', seed: 8 }, 'qf-0': { gameId: 'old', seed: 9 } } }],
    ]),
    games, seeds,
  });
  assert.deepEqual(standings.map(entry => [entry.userId, entry.bracketPoints]), [['complete', 5], ['blank', 0.5], ['wrong', 0]]);
});

test('a bracket scores 1/2/4/8 per correct pick, crediting a team that wins its round whoever it beat', () => {
  const games = [
    cfp('1', 'first-round', 5, 12, 30, 10), cfp('2', 'first-round', 6, 11, 14, 28),
    cfp('3', 'first-round', 7, 10, 20, 13), cfp('4', 'first-round', 8, 9, 3, 24),
    cfp('5', 'quarterfinal', 1, 9, 40, 7),
  ];
  const results = playoffResults(games.map(toFacts), seeds);
  assert.deepEqual([...results.winners['first-round']].sort((a, b) => a - b), [5, 7, 9, 11]);
  const score = scoreBracket(chalk, results);
  // r1-0 (5) and r1-2 (7) right, qf-0 (1) right.
  assert.equal(score.points, 1 + 1 + 2);
  assert.deepEqual(score.decidedRounds, ['first-round']);
  // Picking 11 and 9 to advance is right even though chalk would have missed them.
  assert.equal(scoreBracket({ 'r1-1': 11, 'r1-3': 9 }, results).points, 2);
});

test('the tie-breaker is the combined distance from the real final score', () => {
  const games = [cfp('f', 'final', 1, 2, 27, 21)];
  const { finalScore } = playoffResults(games.map(toFacts), seeds);
  assert.deepEqual(finalScore, { winnerScore: 27, loserScore: 21 });
  assert.equal(finalScoreDistance({ winnerScore: 30, loserScore: 20 }, finalScore), 4);
  assert.equal(finalScoreDistance({ winnerScore: 27, loserScore: 21 }, finalScore), 0);
  assert.equal(finalScoreDistance(null, finalScore), null);
  assert.equal(finalScoreDistance({ winnerScore: 1, loserScore: 0 }, null), null);
});

test('a predicted final score must have a winner that outscores the loser', () => {
  assert.equal(validateFinalScore({ winnerScore: 24, loserScore: 21 }), true);
  assert.equal(validateFinalScore({ winnerScore: 21, loserScore: 21 }), false);
  assert.equal(validateFinalScore({ winnerScore: 17, loserScore: 21 }), false);
  assert.equal(validateFinalScore({ winnerScore: 24.5, loserScore: 21 }), false);
  assert.equal(validateFinalScore({ winnerScore: 24, loserScore: -1 }), false);
  assert.equal(validateFinalScore(null), false);
});

test('the bracket locks at the earliest playoff kickoff and ignores other games', () => {
  const lock = bracketLockTime([
    { kickoff: '2026-12-01T00:00:00.000Z', playoff: null },
    { kickoff: '2026-12-19T17:00:00.000Z', playoff: 'first-round' },
    { kickoff: '2026-12-18T20:00:00.000Z', playoff: 'first-round' },
  ]);
  assert.equal(lock?.toISOString(), '2026-12-18T20:00:00.000Z');
  assert.equal(bracketLockTime([{ kickoff: '2026-12-01T00:00:00.000Z', playoff: null }]), null);
});

const names = new Map(Array.from({ length: 16 }, (_, index) => [String(index + 1), team(String(index + 1))]));
const firstRound = [[5, 12], [6, 11], [7, 10], [8, 9]].map(([home, away]) => ({ home: team(String(home)), away: team(String(away)) }));
// Ranking ids deliberately differ from seed order for the bottom of the field.
const rankingFor = (order: number[]) => order.map((id, index) => ({ rank: index + 1, teamId: String(id) }));

test('seeds come from the committee order once it agrees with the announced first round', () => {
  const derived = deriveSeeds(rankingFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 10, 11, 12]), firstRound, names);
  assert.deepEqual(derived?.map(item => item.id), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']);
});

test('an unranked automatic qualifier fills the remaining lower seed from the published matchups', () => {
  const rankedField = rankingFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  const derived = deriveSeeds(rankedField, firstRound, names);
  assert.deepEqual(derived?.map(item => [item.seed, item.id]), [
    [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'],
    [7, '7'], [8, '8'], [9, '9'], [10, '10'], [11, '11'], [12, '12'],
  ]);
});

test('seeds are withheld when the ranking contradicts the first-round pairings', () => {
  assert.equal(deriveSeeds(rankingFor([1, 2, 3, 5, 4, 6, 7, 8, 9, 10, 11, 12]), firstRound, names), null);
  assert.equal(deriveSeeds(rankingFor([1, 2, 3, 4, 5, 6, 7, 9, 8, 10, 11, 12]), firstRound, names), null);
  assert.equal(deriveSeeds(rankingFor([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), firstRound.slice(0, 3), names), null);
});

test('standings add game points to bracket points and break ties on the final-score guess', () => {
  const members = ['ann', 'bob', 'cy', 'dee'].map(name => ({ userId: name, username: name, avatarUrl: null }));
  const games = [
    game({ id: 'g1', completed: true, homePoints: 28, awayPoints: 14 }),
    cfp('f', 'final', 1, 2, 27, 21),
    cfp('q', 'quarterfinal', 1, 9, 31, 10),
  ].map(toFacts);
  const standings = computePickStandings({
    members,
    picksByUser: new Map([['ann', { g1: 'home' }], ['bob', { g1: 'away' }]]),
    bracketByUser: new Map([
      ['ann', { picks: { final: 1 }, finalScore: { winnerScore: 30, loserScore: 20 } }],
      ['bob', { picks: { 'qf-0': 1, final: 1 }, finalScore: { winnerScore: 27, loserScore: 20 } }],
      ['cy', { picks: { final: 1 }, finalScore: null }],
    ]),
    games, seeds,
  });
  // ann: 1 game + final 8 = 9; bob: 2 (qf) + 8 = 10; cy: 8; dee: 0.
  assert.deepEqual(standings.map(entry => [entry.userId, entry.totalPoints, entry.rank]), [
    ['bob', 10, 1], ['ann', 9, 2], ['cy', 8, 3], ['dee', 0, 4],
  ]);
  const tied = computePickStandings({
    members: members.slice(0, 3),
    picksByUser: new Map(),
    bracketByUser: new Map([
      ['ann', { picks: { final: 1 }, finalScore: { winnerScore: 30, loserScore: 20 } }],
      ['bob', { picks: { final: 1 }, finalScore: { winnerScore: 27, loserScore: 21 } }],
      ['cy', { picks: { final: 1 }, finalScore: null }],
    ]),
    games: [cfp('f', 'final', 1, 2, 27, 21)].map(toFacts), seeds,
  });
  assert.deepEqual(tied.map(entry => [entry.userId, entry.rank]), [['bob', 1], ['ann', 2], ['cy', 3]]);
});

test('null bracket values are dropped so the stored picks always parse back', () => {
  const result = validateBracketPicks({ 'r1-0': null, 'r1-1': 6 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.picks, { 'r1-1': 6 });
});

test('a game list that loses a final, a playoff game or a result is not publishable', () => {
  const accepted = [
    game({ id: 'done', completed: true, homePoints: 3, awayPoints: 0 }),
    game({ id: 'cfp', playoff: 'first-round' }),
    game({ id: 'plain' }),
  ];
  assert.deepEqual(pickGameRegressions(accepted, accepted), []);
  assert.deepEqual(pickGameRegressions(accepted, [accepted[2]]).length, 2);
  assert.equal(pickGameRegressions(accepted, [{ ...accepted[0], completed: false }, accepted[1]]).length, 1);
  assert.equal(pickGameRegressions(accepted, [accepted[0], { ...accepted[1], playoff: null }]).length, 1);
  // A scheduled game that simply disappears (cancelled) does not block publication.
  assert.deepEqual(pickGameRegressions(accepted, [accepted[0], accepted[1]]), []);
});

test('finished games from before the pick cutoff do not block publication', () => {
  const rivalry = game({ id: 'rivalry', week: 13, completed: true, homePoints: 7, awayPoints: 3 });
  const kept = game({ id: 'kept', completed: true, homePoints: 1, awayPoints: 0 });
  assert.deepEqual(pickGameRegressions([rivalry, kept], [kept]), []);
  assert.equal(pickGameRegressions([rivalry, kept], []).length, 1);
});

test('seeds need a second sighting, unchanged, after the confirmation window', () => {
  const field = [{ id: 'a' }, { id: 'b' }];
  const t0 = new Date('2026-12-07T08:00:00.000Z');
  const first = observeSeedCandidate(null, field, t0);
  assert.equal(first.confirmed, false);
  assert.equal(first.changed, true);

  const soon = observeSeedCandidate(first.candidate, field, new Date(t0.getTime() + SEED_CONFIRMATION_MS - 1));
  assert.equal(soon.confirmed, false);
  assert.equal(soon.changed, false);

  const later = observeSeedCandidate(first.candidate, field, new Date(t0.getTime() + SEED_CONFIRMATION_MS));
  assert.equal(later.confirmed, true);

  // A different order (an earlier poll was replaced) restarts the clock.
  const reordered = observeSeedCandidate(first.candidate, [...field].reverse(), new Date(t0.getTime() + SEED_CONFIRMATION_MS * 2));
  assert.equal(reordered.confirmed, false);
  assert.equal(reordered.changed, true);
});

test('only FBS teams are pickable even when the directory carries FCS teams', () => {
  const cfbdTeam = (id: number, classification: string) => ({ id, school: `School ${id}`, classification, logos: [] }) as unknown as CfbdTeam;
  const cfbdGame = (id: number, homeId: number, awayId: number) => ({
    id, homeId, awayId, startDate: '2026-11-28T17:00:00.000Z', startTimeTBD: false, completed: false,
    homePoints: null, awayPoints: null, neutralSite: false, notes: null,
  }) as unknown as CfbdGame;
  const picks = buildPickGames({
    teams: [cfbdTeam(1, 'fbs'), cfbdTeam(2, 'fbs'), cfbdTeam(3, 'fcs')],
    games: [{ ...cfbdGame(10, 1, 2), notes: '  TaxSlayer Gator Bowl  ' }, cfbdGame(11, 1, 3), cfbdGame(12, 3, 3),
      { ...cfbdGame(13, 1, 2), notes: '   ' }, cfbdGame(14, 1, 2)],
    weekForDate: () => 14,
  });
  assert.deepEqual(picks.map(item => item.id), ['10', '13', '14']);
  assert.deepEqual(picks.map(item => item.eventName), ['TaxSlayer Gator Bowl', null, null]);
});

test('bowl logos match event names across sponsors and punctuation without guessing unknown branding', () => {
  assert.ok(bowlLogo('TaxSlayer Gator Bowl')?.includes('Gator_Bowl_Logo.png'));
  assert.equal(bowlLogo('New Sponsor Gator Bowl'), bowlLogo('TaxSlayer Gator Bowl'));
  assert.ok(bowlLogo('Pop-Tarts Bowl')?.includes('Pop-Tarts_Bowl.png'));
  assert.equal(bowlLogo('Sheraton Hawai\u2018i Bowl'), bowlLogo('Hawaii Bowl'));
  assert.ok(bowlLogo('Duke\u2019s Mayo Bowl')?.includes('Duke_s_Mayo_Bowl'));
  assert.equal(bowlLogo('Unknown Bowl'), null);
  assert.equal(bowlLogo('SEC Championship'), null);
  assert.equal(bowlLogo('New Mexico Bowl'), bowlLogo('Isleta New Mexico Bowl'));
  assert.notEqual(bowlLogo('Frisco Football Classic'), bowlLogo('Frisco Bowl'));
});

test('a spread reads from each team side and a pick-em is PK', () => {
  const line = { spread: -7.5, overUnder: 52 };
  assert.equal(spreadLabel(line, 'home'), '-7.5');
  assert.equal(spreadLabel(line, 'away'), '+7.5');
  assert.equal(spreadLabel({ spread: 0, overUnder: null }, 'away'), 'PK');
  assert.equal(spreadLabel(null, 'home'), null);
});

test('one line is kept per wanted game, preferring a known sportsbook', () => {
  const row = (id: number, lines: CfbdGameLines['lines']): CfbdGameLines => ({ id, lines });
  const lines = buildGameLines([
    row(1, [{ provider: 'Other', spread: -3, overUnder: 40 }, { provider: 'DraftKings', spread: -3.5, overUnder: 41.5 }]),
    row(2, [{ provider: 'Other', spread: null, overUnder: 50 }, { provider: 'Another', spread: 2, overUnder: null }]),
    row(3, [{ provider: 'DraftKings', spread: null, overUnder: 44 }]),
    row(4, [{ provider: 'DraftKings', spread: -1, overUnder: 40 }]),
  ], new Set(['1', '2', '3']));
  assert.deepEqual(lines, { '1': { spread: -3.5, overUnder: 41.5 }, '2': { spread: 2, overUnder: null } });
});
