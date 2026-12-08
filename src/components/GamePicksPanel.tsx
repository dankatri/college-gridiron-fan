import { useGames } from '@/hooks/use-games';
import { BracketView } from '@/components/BracketView';
import { GamePicksView } from '@/components/GamePicksView';

interface GamePicksPanelProps {
  leagueId: string;
  view: 'games' | 'bracket';
}

export function GamePicksPanel({ leagueId, view }: GamePicksPanelProps) {
  const { data, isLoading, error } = useGames();
  const games = data?.games ?? [];

  return view === 'bracket'
    ? <BracketView key={leagueId} leagueId={leagueId} seeds={data?.seeds ?? null} games={games} />
    : <GamePicksView key={leagueId} leagueId={leagueId} games={games} isLoading={isLoading} error={error} />;
}
