import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle, Lock, XCircle } from '@phosphor-icons/react';
import { toFacts, type PickGame, type PlayoffRound } from '@/lib/game-picks';
import {
  BRACKET_SLOTS, bracketLockTime, isBracketComplete, MAX_BRACKET_POINTS, playoffResults, pruneBracketPicks,
  ROUND_LABELS, ROUND_POINTS, slotMatchup, validateFinalScore, type BracketPicks, type BracketSlot, type PlayoffSeed,
} from '@/lib/playoff-bracket';
import { fetchBracket, saveBracket } from '@/lib/pick-api';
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

function SeedButton({ seed, selected, disabled, result, onClick }: {
  seed: PlayoffSeed | null; selected: boolean; disabled: boolean; result: 'correct' | 'wrong' | 'pending' | null; onClick: () => void;
}) {
  if (!seed) {
    return <div className="flex flex-1 items-center rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">Winner of earlier round</div>;
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Pick ${seed.name}`}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex flex-1 items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary bg-primary/10 font-semibold' : 'border-border',
        !disabled && !selected && 'hover:bg-muted',
        disabled && 'cursor-default',
        selected && result === 'correct' && 'border-green-600 bg-green-50 text-green-900',
        selected && result === 'wrong' && 'border-red-500 bg-red-50 text-red-900',
      )}
    >
      <span className="w-5 shrink-0 text-center text-xs tabular-nums text-muted-foreground">{seed.seed}</span>
      {seed.logo
        ? <img src={seed.logo} alt="" className="h-6 w-6 shrink-0 object-contain" loading="lazy" />
        : <span className="h-6 w-6 shrink-0 rounded bg-muted" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">{seed.name}</span>
      {selected && result === 'correct' && <CheckCircle size={18} weight="fill" className="shrink-0 text-green-600" aria-label="Correct" />}
      {selected && result === 'wrong' && <XCircle size={18} weight="fill" className="shrink-0 text-red-500" aria-label="Incorrect" />}
    </button>
  );
}

export function BracketView({ leagueId, seeds, games }: BracketViewProps) {
  const now = new Date(useMinuteClock());
  const [picks, setPicks] = useState<BracketPicks>({});
  const [winnerScore, setWinnerScore] = useState('');
  const [loserScore, setLoserScore] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const facts = useMemo(() => games.filter(game => game.playoff !== null).map(toFacts), [games]);
  const lock = useMemo(() => bracketLockTime(facts), [facts]);
  const locked = lock !== null && now >= lock;
  const seedByNumber = useMemo(() => new Map((seeds ?? []).map(seed => [seed.seed, seed])), [seeds]);
  const results = useMemo(() => playoffResults(facts, seeds ?? []), [facts, seeds]);

  useEffect(() => {
    let current = true;
    setLoaded(false);
    setLoadError(null);
    setDirty(false);
    fetchBracket(leagueId).then(result => {
      if (!current) return;
      setPicks(result.picks);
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
      await saveBracket(leagueId, picks, hasScore ? parsedScore : null);
      setDirty(false);
      toast.success(complete && scoreValid ? 'Bracket saved!' : 'Bracket saved. You can come back and finish it before the playoff starts.');
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : 'Your bracket could not be saved');
    } finally {
      setSaving(false);
    }
  };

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
              ? <Badge variant="outline" className="gap-1"><Lock size={12} /> Locked</Badge>
              : lock && <Badge variant="outline">Locks {lock.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          <p>
            Pick every game through the national championship. Points per correct pick:{' '}
            {ROUNDS.map(round => `${ROUND_LABELS[round]} ${ROUND_POINTS[round]}`).join(', ')} (up to {MAX_BRACKET_POINTS}).
            A pick counts when that team wins its round.
          </p>
          <p>Tie-breaker: predict the score of the national championship. The closest combined miss wins any tie on points.</p>
        </CardContent>
      </Card>

      {loadError && <Card><CardContent className="py-4" role="alert">{loadError}</CardContent></Card>}

      {ROUNDS.map(round => (
        <section key={round} aria-label={ROUND_LABELS[round]} className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {ROUND_LABELS[round]} <span className="font-normal normal-case">· {ROUND_POINTS[round]} pt{ROUND_POINTS[round] === 1 ? '' : 's'} each</span>
          </h3>
          {BRACKET_SLOTS.filter(slot => slot.round === round).map(slot => {
            const [a, b] = slotMatchup(slot, picks);
            const seedA = a === null ? null : seedByNumber.get(a) ?? null;
            const seedB = b === null ? null : seedByNumber.get(b) ?? null;
            return (
              <Card key={slot.id}>
                <CardContent className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center">
                  {[[a, seedA], [b, seedB]].map(([number, seed], index) => (
                    <SeedButton
                      key={index}
                      seed={seed as PlayoffSeed | null}
                      selected={number !== null && picks[slot.id] === number}
                      disabled={readOnly || seed === null}
                      result={locked && number !== null && picks[slot.id] === number ? resultFor(slot, number as number) : null}
                      onClick={() => choose(slot, number as number)}
                    />
                  ))}
                </CardContent>
              </Card>
            );
          })}
        </section>
      ))}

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
