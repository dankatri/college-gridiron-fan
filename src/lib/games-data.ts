import { z } from 'zod';
import { createResource } from './async-resource';
import { resourceSource, sourceMetadataFields } from './source-metadata';
import type { PickGame } from './game-picks';
import type { PlayoffSeed } from './playoff-bracket';

const team = z.object({ id: z.string(), name: z.string(), logo: z.string().nullable() });

const gamesPayload = z.object({
  updatedAt: z.string().nullable(),
  games: z.array(z.object({
    id: z.string(), week: z.number().int(), kickoff: z.string(), kickoffTbd: z.boolean(),
    home: team, away: team, homePoints: z.number().nullable(), awayPoints: z.number().nullable(),
    completed: z.boolean(), neutralSite: z.boolean(),
    eventName: z.string().nullable().optional(),
    playoff: z.enum(['first-round', 'quarterfinal', 'semifinal', 'final']).nullable(),
    line: z.object({ spread: z.number(), overUnder: z.number().nullable() }).nullish(),
  })),
  seeds: z.array(team.extend({ seed: z.number().int() })).nullable(),
}).merge(sourceMetadataFields);

export interface GamesData {
  games: PickGame[];
  seeds: PlayoffSeed[] | null;
}

/** Scores turn over every few minutes on a game day, like schedules. */
export const gamesResource = createResource<GamesData>(async (signal) => {
  const response = await fetch('/api/games', { signal });
  if (!response.ok) throw new Error(`/api/games failed: ${response.status}`);
  const payload = gamesPayload.parse(await response.json());
  return { data: { games: payload.games, seeds: payload.seeds }, ...resourceSource(payload) };
}, { ttlMs: 45_000, pollMs: 60_000 });
