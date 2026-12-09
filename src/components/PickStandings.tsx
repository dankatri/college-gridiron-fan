import { useEffect, useState } from 'react';
import { fetchPickStandings, type PickStandingEntry } from '@/lib/pick-api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function PickStandings({ leagueId }: { leagueId: string }) {
  const [standings, setStandings] = useState<PickStandingEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setStandings(null);
    setError(null);
    fetchPickStandings(leagueId)
      .then(result => { if (current) setStandings(result); })
      .catch((reason: unknown) => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load standings'); });
    return () => { current = false; };
  }, [leagueId]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Game Picks standings</CardTitle>
        <p className="text-sm text-muted-foreground">
          One point per correct non-CFP pick, plus bracket points and any completion bonus.
          Ties go to whoever predicted the championship score more closely.
        </p>
      </CardHeader>
      <CardContent>
        {error && <p role="alert">{error}</p>}
        {!error && !standings && <p className="text-muted-foreground">Loading standings...</p>}
        {standings && standings.length === 0 && <p className="text-muted-foreground">No members yet.</p>}
        {standings && standings.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">#</TableHead>
                <TableHead>Member</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Games</TableHead>
                <TableHead className="text-right">Bracket</TableHead>
                <TableHead className="text-right">Score miss</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {standings.map(entry => (
                <TableRow key={entry.userId}>
                  <TableCell>{entry.rank}</TableCell>
                  <TableCell className="font-medium">{entry.username}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{entry.totalPoints}</TableCell>
                  <TableCell className="text-right tabular-nums">{entry.gamePoints}</TableCell>
                  <TableCell className="text-right tabular-nums">{entry.bracketPoints}</TableCell>
                  <TableCell className="text-right tabular-nums">{entry.finalScoreDistance ?? '-'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
