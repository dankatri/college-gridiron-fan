/**
 * Cache keys for the `data_cache` table.
 * Shared by the refresh scripts (writers) and the /api/* handlers (readers).
 */

export const playersCacheKey = (year: number) => `players-${year}`;
export const schedulesCacheKey = (year: number) => `schedules-${year}`;
export const teamsCacheKey = (year: number) => `teams-${year}`;
export const seasonStatsCacheKey = (year: number) => `player-season-stats-${year}`;
/** Live data is stored per week so completed weeks are never overwritten. */
export const liveStatsCacheKey = (year: number, week: number) => `live-stats-${year}-week-${week}`;
/** FBS-vs-FBS games from week 13 on, which members pick winners for. */
export const gamesCacheKey = (year: number) => `games-${year}`;
/** Betting lines per game id, for the games in `games-{year}`. */
export const linesCacheKey = (year: number) => `lines-${year}`;
/** The 12 playoff seeds, written once the committee's final field is known. */
export const playoffCacheKey = (year: number) => `playoff-${year}`;
/** Seeds seen but not yet confirmed by a second, later observation. */
export const playoffCandidateCacheKey = (year: number) => `playoff-candidate-${year}`;
