import { z } from 'zod';
import type { PickSide } from './game-picks';
import type { BracketPicks, FinalScore, LateBracketPicks, SlotId } from './playoff-bracket';

async function request<T>(url: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(20_000), ...init });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof payload?.error === 'string' ? payload.error : 'The request failed. Please retry.');
  return schema.parse(payload);
}

const json = (method: 'PUT', body: unknown): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

const side = z.enum(['home', 'away']);
const finalScore = z.object({ winnerScore: z.number(), loserScore: z.number() });

export const fetchGamePicks = (leagueId: string) =>
  request(`/api/leagues/${leagueId}/game-picks`, z.object({
    picks: z.array(z.object({ gameId: z.string(), week: z.number(), pick: side })),
  })).then(({ picks }) => Object.fromEntries(picks.map(entry => [entry.gameId, entry.pick])) as Record<string, PickSide>);

export const saveGamePick = (leagueId: string, gameId: string, pick: PickSide | null) =>
  request(`/api/leagues/${leagueId}/game-picks`, z.object({ saved: z.number() }), json('PUT', { picks: [{ gameId, pick }] }));

export const fetchBracket = (leagueId: string) =>
  request(`/api/leagues/${leagueId}/bracket`, z.object({
    picks: z.record(z.number()), finalScore: finalScore.nullable(),
    latePicks: z.record(z.object({ gameId: z.string(), seed: z.number() })).default({}), bonusPoints: z.number().default(0),
  })).then(result => ({ ...result, picks: result.picks as BracketPicks, latePicks: result.latePicks as LateBracketPicks }));

export const saveBracket = (leagueId: string, picks: BracketPicks, score: FinalScore | null) =>
  request(`/api/leagues/${leagueId}/bracket`, z.object({ saved: z.boolean(), bonusPoints: z.number().default(0) }), json('PUT', { picks, finalScore: score }));

export const saveLateBracketPick = (leagueId: string, slot: SlotId, gameId: string, seed: number) =>
  request(`/api/leagues/${leagueId}/bracket`, z.object({ saved: z.boolean() }), json('PUT', { slot, gameId, seed }));

export const pickStandingSchema = z.object({
  userId: z.string(), username: z.string(), avatarUrl: z.string().nullable(), rank: z.number(),
  totalPoints: z.number(), gamePoints: z.number(), gamesDecided: z.number(), bracketPoints: z.number(),
  finalScoreDistance: z.number().nullable(),
});
export type PickStandingEntry = z.infer<typeof pickStandingSchema>;

export const fetchPickStandings = (leagueId: string) =>
  request(`/api/leagues/${leagueId}/pick-standings`, z.object({ standings: z.array(pickStandingSchema) }))
    .then(result => result.standings);
