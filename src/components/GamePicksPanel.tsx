import { useGames } from '@/hooks/use-games';
import { BracketView } from '@/components/BracketView';
import { GamePicksView } from '@/components/GamePicksView';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface GamePicksPanelProps {
  leagueId: string;
  week: number;
}

export function GamePicksPanel({ leagueId, week }: GamePicksPanelProps) {
  const { data, isLoading, error } = useGames();
  const games = data?.games ?? [];

  return (
    <Tabs defaultValue="games">
      <TabsList className="grid w-full grid-cols-2 sm:w-[360px]">
        <TabsTrigger value="games">Weekly games</TabsTrigger>
        <TabsTrigger value="bracket">Playoff bracket</TabsTrigger>
      </TabsList>
      <TabsContent value="games" className="mt-4">
        <GamePicksView key={`${leagueId}-${week}`} leagueId={leagueId} week={week} games={games} isLoading={isLoading} error={error} />
      </TabsContent>
      <TabsContent value="bracket" className="mt-4">
        <BracketView key={leagueId} leagueId={leagueId} seeds={data?.seeds ?? null} games={games} />
      </TabsContent>
    </Tabs>
  );
}
