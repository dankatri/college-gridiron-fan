import { sql } from 'drizzle-orm';
import type { BracketPicks, FinalScore, SlotId } from '../lib/playoff-bracket';

type BracketOwner = { leagueId: string; userId: string; season: number };

export function writeOriginalBracket(owner: BracketOwner, picks: BracketPicks, score: FinalScore | null, deadline: string) {
  return sql`
    insert into bracket_picks (league_id, user_id, season, picks, final_winner_score, final_loser_score, updated_at)
    select ${owner.leagueId}::uuid, ${owner.userId}::uuid, ${owner.season}, ${JSON.stringify(picks)}::jsonb,
      ${score?.winnerScore ?? null}::int, ${score?.loserScore ?? null}::int, statement_timestamp()
    where clock_timestamp() < ${deadline}::timestamptz
    on conflict (league_id, user_id, season) do update
    set picks = excluded.picks, final_winner_score = excluded.final_winner_score,
      final_loser_score = excluded.final_loser_score, updated_at = statement_timestamp()
    where clock_timestamp() < ${deadline}::timestamptz
    returning 1
  `;
}

export function writeLateBracketPick(owner: BracketOwner, slot: SlotId, pick: { gameId: string; seed: number },
  teams: readonly [number, number], deadline: string) {
  return sql`
    insert into bracket_picks (league_id, user_id, season, picks, late_picks)
    select ${owner.leagueId}::uuid, ${owner.userId}::uuid, ${owner.season}, '{}'::jsonb, ${JSON.stringify({ [slot]: pick })}::jsonb
    where clock_timestamp() < ${deadline}::timestamptz
    on conflict (league_id, user_id, season) do update
    set late_picks = bracket_picks.late_picks || excluded.late_picks
    where clock_timestamp() < ${deadline}::timestamptz
      and coalesce((bracket_picks.picks->>${slot}::text)::int not in (${teams[0]}::int, ${teams[1]}::int), true)
    returning 1
  `;
}
