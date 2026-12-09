import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle, Lock, XCircle } from '@phosphor-icons/react';
import { isGameLocked, toFacts, winnerSide, type PickGame, type PlayoffRound } from '@/lib/game-picks';
import {
  actualBracketMatchups, BRACKET_COMPLETION_BONUS, BRACKET_SLOTS, bracketLockTime, canPickLate, isBracketComplete,
  MAX_BRACKET_POINTS, playoffResults, pruneBracketPicks,
  ROUND_LABELS, ROUND_POINTS, slotMatchup, validateFinalScore,
  type BracketPicks, type BracketSlot, type FinalScore, type LateBracketPicks, type PlayoffSeed, type SlotId,
} from '@/lib/playoff-bracket';
import { fetchBracket, saveBracket, saveLateBracketPick } from '@/lib/pick-api';
import { useMinuteClock } from '@/hooks/use-minute-clock';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface BracketViewProps {
  leagueId: string;
  seeds: readonly PlayoffSeed[] | null;
  games: readonly PickGame[];
}

const ROUNDS: PlayoffRound[] = ['first-round', 'quarterfinal', 'semifinal', 'final'];

// Center each later matchup between its feeder games on the eight-row board.
const MATCHUP_ROWS: Record<SlotId, number> = {
  'r1-3': 1, 'r1-0': 3, 'r1-2': 5, 'r1-1': 7,
  'qf-0': 1, 'qf-1': 3, 'qf-2': 5, 'qf-3': 7,
  'sf-0': 2, 'sf-1': 6, final: 4,
};
const BOARD_SLOTS = [...BRACKET_SLOTS].sort((a, b) => MATCHUP_ROWS[a.id] - MATCHUP_ROWS[b.id]);

function SeedButton({ seed, placeholder, selected, disabled, result, onClick }: {
  seed: PlayoffSeed | null; placeholder?: string; selected: boolean; disabled: boolean; result: 'correct' | 'wrong' | 'pending' | null; onClick: () => void;
}) {
  if (!seed) {
    return <div className="flex h-11 items-center gap-2 px-2 text-xs text-muted-foreground"><span aria-hidden="true">–</span>{placeholder}</div>;
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Pick ${seed.name}`}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex h-11 w-full items-center gap-2 px-2 text-left text-sm transition-colors',
        'focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        selected ? 'bg-primary/15 font-semibold' : '',
        !disabled && !selected && 'hover:bg-muted',
        disabled && 'cursor-default',
        selected && result === 'correct' && 'bg-green-50 text-green-900',
        selected && result === 'wrong' && 'bg-red-50 text-red-900',
      )}
    >
      <span className="w-5 shrink-0 text-center text-xs tabular-nums text-muted-foreground">{seed.seed}</span>
      {seed.logo
        ? <img src={seed.logo} alt="" className="h-6 w-6 shrink-0 object-contain" loading="lazy" />
        : <span className="h-6 w-6 shrink-0 rounded bg-muted" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{seed.name}</span>
      {selected && result === 'correct' && <CheckCircle size={18} weight="fill" className="shrink-0 text-green-600" aria-label="Correct" />}
      {selected && result === 'wrong' && <XCircle size={18} weight="fill" className="shrink-0 text-red-500" aria-label="Incorrect" />}
      {selected && (result === null || result === 'pending') && <CheckCircle size={16} weight="fill" className="shrink-0 text-primary" aria-hidden="true" />}
    </button>
  );
}

export function BracketView({ leagueId, seeds, games }: BracketViewProps) {
  const now = new Date(useMinuteClock());
  const [draftPicks, setPicks] = useState<BracketPicks>({});
  const [savedPicks, setSavedPicks] = useState<BracketPicks>({});
  const [draftWinnerScore, setWinnerScore] = useState('');
  const [draftLoserScore, setLoserScore] = useState('');
  const [savedScore, setSavedScore] = useState<FinalScore | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [latePicks, setLatePicks] = useState<LateBracketPicks>({});
  const [bonusPoints, setBonusPoints] = useState(0);

  const facts = useMemo(() => games.filter(game => game.playoff !== null).map(toFacts), [games]);
  const lock = useMemo(() => bracketLockTime(facts), [facts]);
  const locked = lock !== null && now >= lock;
  const picks = locked ? savedPicks : draftPicks;
  const winnerScore = locked ? String(savedScore?.winnerScore ?? '') : draftWinnerScore;
  const loserScore = locked ? String(savedScore?.loserScore ?? '') : draftLoserScore;
  const seedByNumber = useMemo(() => new Map((seeds ?? []).map(seed => [seed.seed, seed])), [seeds]);
  const results = useMemo(() => playoffResults(facts, seeds ?? []), [facts, seeds]);
  const matchups = useMemo(() => actualBracketMatchups(facts, seeds ?? []), [facts, seeds]);

  useEffect(() => {
    let current = true;
    setLoaded(false);
    setLoadError(null);
    setDirty(false);
    fetchBracket(leagueId).then(result => {
      if (!current) return;
      setPicks(result.picks);
      setSavedPicks(result.picks);
      setSavedScore(result.finalScore);
      setLatePicks(result.latePicks);
      setBonusPoints(result.bonusPoints ?? 0);
      setWinnerScore(result.finalScore ? String(result.finalScore.winnerScore) : '');
      setLoserScore(result.finalScore ? String(result.finalScore.loserScore) : '');
      setLoaded(true);
    }).catch((reason: unknown) => {
      if (current) setLoadError(reason instanceof Error ? reason.message : 'Could not load your bracket');
    });
    return () => { current = false; };
  }, [leagueId]);

  if (!seeds) {
    return (
      <Card><CardContent className="space-y-1 py-6">
        <p className="font-medium">The playoff bracket opens once the field is set.</p>
        <p className="text-sm text-muted-foreground">
          After the committee announces the 12 teams you can fill out the whole bracket, with a tie-breaker for the national championship score.
        </p>
      </CardContent></Card>
    );
  }

  const readOnly = locked || !loaded || saving;
  const choose = (slot: BracketSlot, seed: number) => {
    if (readOnly) return;
    setPicks(current => pruneBracketPicks({ ...current, [slot.id]: current[slot.id] === seed ? undefined : seed }));
    setDirty(true);
  };

  const finalSlot = BRACKET_SLOTS.find(slot => slot.id === 'final')!;
  const [finalistA, finalistB] = slotMatchup(finalSlot, picks);
  const champion = picks.final ?? null;
  const runnerUp = champion === null ? null : champion === finalistA ? finalistB : finalistA;
  const parsedScore = { winnerScore: Number(winnerScore), loserScore: Number(loserScore) };
  const hasScore = winnerScore.trim() !== '' || loserScore.trim() !== '';
  const scoreValid = validateFinalScore(parsedScore) && winnerScore.trim() !== '' && loserScore.trim() !== '';
  const complete = isBracketComplete(picks);

  const save = async () => {
    if (hasScore && !scoreValid) {
      toast.error('The final score needs whole numbers, with the winner ahead of the loser');
      return;
    }
    setSaving(true);
    try {
      const score = hasScore ? parsedScore : null;
      const { bonusPoints } = await saveBracket(leagueId, picks, score);
      setSavedPicks(picks);
      setSavedScore(score);
      setBonusPoints(bonusPoints ?? 0);
      setDirty(false);
      toast.success(complete ? 'Bracket saved!' : 'Bracket saved. You can come back and finish it before the playoff starts.');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Your bracket could not be saved');
    } finally {
      setSaving(false);
    }
  };

  const saveLate = async (slot: SlotId, gameId: string, seed: number) => {
    setSaving(true);
    try {
      await saveLateBracketPick(leagueId, slot, gameId, seed);
      setLatePicks(current => ({ ...current, [slot]: { gameId, seed } }));
      toast.success('Half-point pick saved');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Your pick could not be saved');
    } finally {
      setSaving(false);
    }
  };

  const lateMatchups = locked && loaded ? BOARD_SLOTS.flatMap(slot => {
    const matchup = matchups.get(slot.id);
    if (!matchup) return [];
    const selected = latePicks[slot.id]?.gameId === matchup.game.id ? latePicks[slot.id]?.seed : undefined;
    const gameLocked = isGameLocked(matchup.game, now);
    if (selected === undefined && (gameLocked || !canPickLate(picks[slot.id], matchup))) return [];
    return [{ slot, matchup, selected, gameLocked }];
  }).sort((a, b) => a.matchup.game.kickoff.localeCompare(b.matchup.game.kickoff)) : [];

  const resultFor = (slot: BracketSlot, seed: number): 'correct' | 'wrong' | 'pending' => {
    const decided = results.winners[slot.round];
    const roundSlots = BRACKET_SLOTS.filter(item => item.round === slot.round).length;
    if (decided.has(seed)) return 'correct';
    return decided.size >= roundSlots ? 'wrong' : 'pending';
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-lg">
            <span>College Football Playoff bracket</span>
            {locked
              ? <Badge variant="outline" className="gap-1"><Lock size={12} /> Original picks locked</Badge>
              : lock && <Badge variant="outline">Locks {lock.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          <p>
            Pick every game through the national championship. Points per correct pick:{' '}
            {ROUNDS.map(round => `${ROUND_LABELS[round]} ${ROUND_POINTS[round]}`).join(', ')} (up to {MAX_BRACKET_POINTS}).
            A pick counts when that team wins its round.
          </p>
          <p>Save all {BRACKET_SLOTS.length} picks before the first kickoff for {BRACKET_COMPLETION_BONUS} bonus points.
            After that, pick a confirmed matchup for half points if your original pick is out or blank. Each game locks at kickoff.</p>
          {bonusPoints > 0 && <Badge variant="outline">+{bonusPoints} complete bracket bonus</Badge>}
          <p>Tie-breaker: predict the score of the national championship. The closest combined miss wins any tie on points.</p>
        </CardContent>
      </Card>

      {loadError && <Card><CardContent className="py-4" role="alert">{loadError}</CardContent></Card>}

      {lateMatchups.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-lg">Half-point picks</CardTitle></CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            {lateMatchups.map(({ slot, matchup, selected, gameLocked }) => {
              const { game, teams } = matchup;
              const winner = winnerSide(game);
              const winnerId = winner === 'home' ? game.homeId : winner === 'away' ? game.awayId : null;
              const original = picks[slot.id];
              return (
                <div key={slot.id} role="group"
                  aria-label={teams.map(seed => seedByNumber.get(seed)?.name).join(' vs. ')}
                  className="overflow-hidden divide-y rounded-lg border">
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    {ROUND_LABELS[slot.round]} · {ROUND_POINTS[slot.round] / 2} pts · {gameLocked ? 'Locked' : 'Open'}
                    {' · '}{original === undefined ? 'Originally blank' : `Original pick: ${seedByNumber.get(original)?.name}`}
                  </p>
                  {teams.map(number => {
                    const seed = seedByNumber.get(number) ?? null;
                    return <SeedButton key={number} seed={seed} selected={selected === number}
                      disabled={saving || gameLocked || !canPickLate(original, matchup)}
                      result={winnerId ? winnerId === seed?.id ? 'correct' : 'wrong' : null}
                      onClick={() => { if (selected !== number) void saveLate(slot.id, game.id, number); }} />;
                  })}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground lg:hidden">Scroll sideways to follow your picks through each round.</p>
      <div role="region" aria-label="Tournament bracket" tabIndex={0}
        className="overflow-x-auto rounded-xl border bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="grid min-w-[51rem] grid-cols-[1fr_2rem_1fr_2rem_1fr_2rem_1fr] p-3 sm:p-4">
          {ROUNDS.map((round, index) => (
            <section key={round} aria-label={ROUND_LABELS[round]} className="row-start-1 min-w-0"
              style={{ gridColumn: index * 2 + 1 }}>
              <h3 className="flex h-14 flex-col justify-center border-b border-border text-xs font-bold uppercase tracking-wider">
                {ROUND_LABELS[round]}
                <span className="font-medium normal-case tracking-normal text-muted-foreground">{ROUND_POINTS[round]} {ROUND_POINTS[round] === 1 ? 'point' : 'points'} each</span>
              </h3>
              <div className="grid grid-rows-[repeat(8,3.75rem)]">
                {BOARD_SLOTS.filter(slot => slot.round === round).map((slot, matchupIndex) => {
                  const label = round === 'final' ? ROUND_LABELS.final : `${ROUND_LABELS[round]} matchup ${matchupIndex + 1}`;
                  return (
                    <div key={slot.id} role="group" aria-label={label} className={cn(
                      'self-center divide-y overflow-hidden rounded-lg border border-border bg-card shadow-sm',
                      round === 'final' && 'border-primary/60 ring-1 ring-primary/20',
                    )} style={{ gridRow: `${MATCHUP_ROWS[slot.id]} / span 2` }}>
                      {slotMatchup(slot, picks).map((number, side) => {
                        const source = side === 0 ? slot.a : slot.b;
                        const feeder = 'winnerOf' in source ? BOARD_SLOTS.find(item => item.id === source.winnerOf) : null;
                        const feederIndex = feeder ? BOARD_SLOTS.filter(item => item.round === feeder.round).indexOf(feeder) : -1;
                        const selected = number !== null && picks[slot.id] === number;
                        return <SeedButton key={side}
                          seed={number === null ? null : seedByNumber.get(number) ?? null}
                          placeholder={feeder ? `Winner of ${ROUND_LABELS[feeder.round]} ${feederIndex + 1}` : undefined}
                          selected={selected} disabled={readOnly}
                          result={locked && selected ? resultFor(slot, number) : null}
                          onClick={() => { if (number !== null) choose(slot, number); }} />;
                      })}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {ROUNDS.slice(1).map((round, index) => (
            <svg key={round} aria-hidden="true" viewBox="0 0 32 8" preserveAspectRatio="none"
              className="pointer-events-none row-start-1 mt-14 h-[30rem] w-full"
              style={{ gridColumn: index * 2 + 2 }}>
              {BOARD_SLOTS.filter(slot => slot.round === round).map(slot => {
                const center = MATCHUP_ROWS[slot.id];
                const feeders = [slot.a, slot.b].flatMap(source => 'winnerOf' in source ? [source.winnerOf] : []);
                return <g key={slot.id} fill="none" strokeWidth="1.5">
                  {feeders.map(id => <path key={id}
                    d={`M0 ${MATCHUP_ROWS[id]} H16 V${center}`}
                    vectorEffect="non-scaling-stroke" className={picks[id] === undefined ? 'stroke-muted-foreground/50' : 'stroke-primary'} />)}
                  <path d={`M16 ${center} H32`} vectorEffect="non-scaling-stroke"
                    className={feeders.some(id => picks[id] !== undefined) ? 'stroke-primary' : 'stroke-muted-foreground/50'} />
                </g>;
              })}
            </svg>
          ))}
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-lg">Tie-breaker: national championship score</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {champion === null
              ? 'Pick a national champion above, then predict the score.'
              : `Predict the final score with ${seedByNumber.get(champion)?.name ?? 'your champion'} winning.`}
          </p>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <Label htmlFor="final-winner-score">{champion === null ? 'Winner' : seedByNumber.get(champion)?.name} score</Label>
              <Input id="final-winner-score" inputMode="numeric" className="w-28" value={winnerScore} disabled={readOnly || champion === null}
                onChange={event => { setWinnerScore(event.target.value.replace(/\D/g, '').slice(0, 3)); setDirty(true); }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="final-loser-score">{runnerUp === null ? 'Runner-up' : seedByNumber.get(runnerUp)?.name} score</Label>
              <Input id="final-loser-score" inputMode="numeric" className="w-28" value={loserScore} disabled={readOnly || champion === null}
                onChange={event => { setLoserScore(event.target.value.replace(/\D/g, '').slice(0, 3)); setDirty(true); }} />
            </div>
            {results.finalScore && (
              <p className="text-sm text-muted-foreground">Actual: {results.finalScore.winnerScore}-{results.finalScore.loserScore}</p>
            )}
          </div>
          {hasScore && !scoreValid && champion !== null && (
            <p className="text-sm text-red-600" role="alert">Use whole numbers, with the champion's score higher than the runner-up's.</p>
          )}
        </CardContent>
      </Card>

      {!locked && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void save()} disabled={!loaded || saving || !dirty}>
            {saving ? 'Saving...' : 'Save bracket'}
          </Button>
          <span className="text-sm text-muted-foreground">
            {complete && scoreValid ? 'Complete' : `Not finished yet: ${[
              !complete && 'some games are unpicked',
              !scoreValid && 'no tie-breaker score',
            ].filter(Boolean).join(', ')}`}
          </span>
        </div>
      )}
    </div>
  );
}
