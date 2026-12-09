import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle, Lock, XCircle } from '@phosphor-icons/react';
import { isGameLocked, postseasonPickGames, spreadLabel, winnerSide, type PickGame, type PickSide, type PickTeam } from '@/lib/game-picks';
import { fetchGamePicks, saveGamePick } from '@/lib/pick-api';
import { bowlLogo } from '@/lib/bowl-branding';
import { useMinuteClock } from '@/hooks/use-minute-clock';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface GamePicksViewProps {
  leagueId: string;
  games: readonly PickGame[];
  isLoading: boolean;
  error: Error | null;
}

const dayLabel = (kickoff: string) =>
  new Date(kickoff).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

function TeamButton({ team, points, spread, side, selected, locked, result, onPick }: {
  team: PickTeam; points: number | null; spread: string | null; side: PickSide; selected: boolean; locked: boolean;
  result: 'correct' | 'wrong' | null; onPick: (side: PickSide) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`Pick ${team.name}`}
      disabled={locked}
      onClick={() => onPick(side)}
      className={cn(
        'relative flex min-h-36 min-w-0 flex-1 flex-col items-center justify-center gap-2 rounded-md border px-2 py-4 text-center transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        selected ? 'border-primary bg-primary/10 font-semibold' : 'border-border',
        !locked && !selected && 'hover:bg-muted',
        locked && 'cursor-default opacity-90',
        selected && result === 'correct' && 'border-green-600 bg-green-50 text-green-900',
        selected && result === 'wrong' && 'border-red-500 bg-red-50 text-red-900',
      )}
    >
      {selected && result === 'correct' && <CheckCircle size={18} weight="fill" className="absolute right-2 top-2 text-green-600" aria-label="Correct" />}
      {selected && result === 'wrong' && <XCircle size={18} weight="fill" className="absolute right-2 top-2 text-red-500" aria-label="Incorrect" />}
      {team.logo
        ? <img src={team.logo} alt="" className="h-14 w-14 shrink-0 object-contain" loading="lazy" />
        : <span className="h-14 w-14 shrink-0 rounded bg-muted" aria-hidden="true" />}
      <span className="w-full text-balance break-words text-sm leading-tight sm:text-base">{team.name}</span>
      {points !== null && <span className="text-xl font-semibold tabular-nums">{points}</span>}
      {spread !== null && <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground" aria-label={`Spread ${spread}`}>{spread}</span>}
    </button>
  );
}

export function GamePicksView({ leagueId, games, isLoading, error }: GamePicksViewProps) {
  const clock = useMinuteClock();
  const now = new Date(clock);
  const [picks, setPicks] = useState<Record<string, PickSide> | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A game's buttons stay disabled until its save settles, so requests for one
  // game can never overtake each other and leave the display ahead of the data.
  const inFlight = useRef(new Set<string>());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const weekGames = useMemo(() => postseasonPickGames(games, new Date(clock)), [games, clock]);

  useEffect(() => {
    let current = true;
    setPicks(null);
    setLoadError(null);
    fetchGamePicks(leagueId)
      .then(result => { if (current) setPicks(result); })
      .catch((reason: unknown) => { if (current) setLoadError(reason instanceof Error ? reason.message : 'Could not load your picks'); });
    return () => { current = false; };
  }, [leagueId]);

  const choose = async (game: PickGame, side: PickSide) => {
    if (!picks || isGameLocked(game, new Date()) || inFlight.current.has(game.id)) return;
    inFlight.current.add(game.id);
    setSaving(new Set(inFlight.current));
    const previous = picks[game.id];
    // Tapping the chosen team again clears the pick.
    const next = previous === side ? null : side;
    const apply = (value: PickSide | null) => setPicks(current => {
      const copy = { ...(current ?? {}) };
      if (value) copy[game.id] = value; else delete copy[game.id];
      return copy;
    });
    apply(next);
    try {
      await saveGamePick(leagueId, game.id, next);
    } catch (reason) {
      apply(previous ?? null);
      toast.error(reason instanceof Error ? reason.message : 'Your pick could not be saved');
    } finally {
      inFlight.current.delete(game.id);
      setSaving(new Set(inFlight.current));
    }
  };

  const days = useMemo(() => {
    const grouped = new Map<string, PickGame[]>();
    for (const game of weekGames) {
      const label = dayLabel(game.kickoff);
      grouped.set(label, [...(grouped.get(label) ?? []), game]);
    }
    return [...grouped];
  }, [weekGames]);

  const pickedCount = weekGames.filter(game => picks?.[game.id]).length;
  const correctCount = weekGames.filter(game => {
    const winner = winnerSide(game);
    return winner !== null && picks?.[game.id] === winner;
  }).length;

  if (isLoading && games.length === 0) return <Card><CardContent className="py-6">Loading games...</CardContent></Card>;
  if (error && games.length === 0) return <Card><CardContent className="py-6" role="alert">Games could not be loaded. {error.message}</CardContent></Card>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-lg">
            <span>Bowls/Post Season</span>
            {weekGames.length > 0 && (
              <Badge variant="outline">{pickedCount} of {weekGames.length} picked{correctCount > 0 && ` · ${correctCount} correct`}</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          Choose the winner of each game. One point for every correct pick. Each game locks when it kicks off.
          {' College Football Playoff games are picked separately using the Playoff bracket button above.'}
        </CardContent>
      </Card>

      {loadError && <Card><CardContent className="py-4" role="alert">{loadError}</CardContent></Card>}

      {weekGames.length === 0 && (
        <Card><CardContent className="py-6 text-muted-foreground">
          No non-CFP postseason games are scheduled yet.
        </CardContent></Card>
      )}

      {days.map(([label, dayGames]) => (
        <section key={label} aria-label={label} className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{label}</h3>
          {dayGames.map(game => {
            const locked = isGameLocked(game, now);
            const busy = saving.has(game.id);
            const winner = winnerSide(game);
            const mine = picks?.[game.id];
            const resultFor = (side: PickSide) => winner === null ? null : winner === side ? 'correct' : 'wrong';
            const started = game.homePoints !== null || game.awayPoints !== null;
            const logo = game.eventName ? bowlLogo(game.eventName) : null;
            return (
              <Card key={game.id}>
                <CardContent className="space-y-2 py-3">
                  {game.eventName && (
                    <div className="flex items-center gap-3 border-b pb-3">
                      {logo && <img src={logo} alt="" width={48} height={48} loading="lazy"
                        className="h-12 w-12 shrink-0 rounded bg-white p-1 object-contain"
                        onError={event => { event.currentTarget.hidden = true; }} />}
                      <h4 className="min-w-0 text-balance break-words text-sm font-semibold leading-snug sm:text-base">{game.eventName}</h4>
                    </div>
                  )}
                  <div className="flex items-stretch gap-2">
                    <TeamButton team={game.away} points={started ? game.awayPoints : null} spread={spreadLabel(game.line, 'away')} side="away"
                      selected={mine === 'away'} locked={locked || !picks || busy} result={mine === 'away' ? resultFor('away') : null} onPick={side => void choose(game, side)} />
                    <span className="flex items-center text-sm text-muted-foreground">{game.neutralSite ? 'vs' : 'at'}</span>
                    <TeamButton team={game.home} points={started ? game.homePoints : null} spread={spreadLabel(game.line, 'home')} side="home"
                      selected={mine === 'home'} locked={locked || !picks || busy} result={mine === 'home' ? resultFor('home') : null} onPick={side => void choose(game, side)} />
                  </div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {game.completed ? 'Final'
                        : game.kickoffTbd ? 'Time TBD'
                          : new Date(game.kickoff).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                    </span>
                    {game.line?.overUnder != null && <span>O/U {game.line.overUnder}</span>}
                    {locked && !game.completed && <span className="flex items-center gap-1"><Lock size={12} /> Locked{!mine && ' - no pick'}</span>}
                    {game.completed && !mine && <span>No pick</span>}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </section>
      ))}
      {!picks && !loadError && weekGames.length > 0 && <p className="text-sm text-muted-foreground">Loading your picks...</p>}
    </div>
  );
}
