import { sql } from 'drizzle-orm';
import { gamesCacheKey, playersCacheKey, schedulesCacheKey } from './cache-keys';
import { sourceMetadataKey } from './cache-publication';
import { ALL_WEEKS } from '../lib/types';

/** Mirrors completedGameWeeks without transferring the whole schedule snapshot. */
export function projectCompletedGameWeeks(year: number) {
  return sql`
    with teams as materialized (
      select t.value
      from data_cache c
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(c.data) = 'array' then c.data else '[]'::jsonb end
      ) t(value)
      where c.key = ${schedulesCacheKey(year)}
    ), games as materialized (
      select g.value
      from teams t
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(t.value->'weeklyGames') = 'array'
          then t.value->'weeklyGames' else '[]'::jsonb end
      ) g(value)
    )
    select g.value->'week' as week
    from games g
    where g.value->'isByeWeek' = 'false'::jsonb
      and ${JSON.stringify(ALL_WEEKS)}::jsonb @> jsonb_build_array(g.value->'week')
      and not exists (select 1 from teams t where
        jsonb_typeof(t.value->'weeklyGames') is distinct from 'array')
      and not exists (select 1 from games invalid where not coalesce(
        case when jsonb_typeof(invalid.value->'week') = 'number'
          then (invalid.value->>'week')::numeric = trunc((invalid.value->>'week')::numeric)
          else false end
        and jsonb_typeof(invalid.value->'isByeWeek') = 'boolean'
        and (not (invalid.value ? 'gameId') or jsonb_typeof(invalid.value->'gameId') = 'string')
        and (not (invalid.value ? 'isCompleted') or jsonb_typeof(invalid.value->'isCompleted') = 'boolean')
        and (not (invalid.value ? 'teamPoints') or jsonb_typeof(invalid.value->'teamPoints') = 'number')
        and (not (invalid.value ? 'opponentPoints') or jsonb_typeof(invalid.value->'opponentPoints') = 'number'),
        false))
    group by g.value->'week'
    having bool_and(coalesce(
      length(g.value->>'gameId') > 0 and g.value->'isCompleted' = 'true'::jsonb
      and jsonb_typeof(g.value->'teamPoints') = 'number'
      and jsonb_typeof(g.value->'opponentPoints') = 'number', false))
    order by week`;
}

/** Explicit rollout switches, never an exception-driven fallback. */
export function cacheQueryMode(name: 'LEADERBOARD_QUERY_MODE' | 'PLAYER_LOG_QUERY_MODE' | 'MEMBER_LINEUP_QUERY_MODE') {
  const mode = process.env[name] ?? 'legacy';
  if (mode !== 'legacy' && mode !== 'projected') throw new Error(`Invalid ${name}`);
  return mode;
}

function startedGamesExpression() {
  return sql`(
    coalesce(jsonb_array_length(nullif(c.data->'stats', 'null'::jsonb)), 0) > 0
    or exists (
      select 1 from jsonb_array_elements(coalesce(nullif(c.data->'games', 'null'::jsonb), '[]'::jsonb)) game
      where game->>'status' in ('in-progress', 'final')
    )
  )`;
}

export function projectStartedWeeks(year: number, weeks: number[]) {
  return sql`
    select c.data->'week' as week
    from data_cache c
    where c.key like ${`live-stats-${year}-week-%`}
      and ${JSON.stringify(weeks)}::jsonb @> jsonb_build_array(c.data->'week')
      and ${startedGamesExpression()}
    order by c.key`;
}

export function projectWeeklyScores(year: number, requested: Record<number, string[]>) {
  const selections = JSON.stringify(requested);
  return sql`
    select c.key, c.updated_at as "updatedAt",
      jsonb_build_object('week', c.data->'week',
        'statsAvailable', coalesce(jsonb_typeof(c.data->'stats') = 'array', false),
        'hasStartedGames', ${startedGamesExpression()},
        'stats', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'playerId', s.value->'playerId', 'fantasyPoints', s.value->'fantasyPoints'
        ) order by s.ordinality), '[]'::jsonb)
        from jsonb_array_elements(coalesce(nullif(c.data->'stats', 'null'::jsonb), '[]'::jsonb))
          with ordinality as s(value, ordinality)
        where wanted.player_ids ? (s.value->>'playerId')
      )) as data
    from data_cache c
    join jsonb_each(${selections}::jsonb) as wanted(week, player_ids)
      on wanted.week = c.data->>'week'
    where c.key like ${`live-stats-${year}-week-%`}
    order by c.key`;
}

/** Player logs use the FIRST matching stat, unlike scoreboard maps (last wins). */
export function projectPlayerLog(year: number, playerId: string) {
  return sql`
    select c.key, c.updated_at as "updatedAt",
      jsonb_build_object('week', c.data->'week', 'stats', jsonb_build_array(found.value)) as data
    from data_cache c
    cross join lateral (
      select s.value
      from jsonb_array_elements(coalesce(nullif(c.data->'stats', 'null'::jsonb), '[]'::jsonb))
        with ordinality as s(value, ordinality)
      where s.value->'playerId' = to_jsonb(${playerId}::text)
      order by s.ordinality limit 1
    ) found
    where c.key like ${`live-stats-${year}-week-%`}
    order by c.key`;
}

export function projectPlayers(year: number, playerIds: string[]) {
  return sql`
    select c.key, c.updated_at as "updatedAt", (
      select coalesce(jsonb_agg(p.value order by p.ordinality), '[]'::jsonb)
      from jsonb_array_elements(c.data) with ordinality as p(value, ordinality)
      where ${JSON.stringify(playerIds)}::jsonb ? (p.value->>'id')
    ) as data
    from data_cache c where c.key = ${playersCacheKey(year)}`;
}

/**
 * The id and team of every pooled player, in pool order. The live refresh maps
 * athletes to ids and teams to a roster, which needs two short fields of a row
 * that is several megabytes. Fetching the whole pool on every poll was the
 * largest single read against Neon's transfer quota.
 */
export function projectPlayerIdentities(year: number) {
  return sql`
    select c.key, c.updated_at as "updatedAt", (
      select coalesce(jsonb_agg(
        jsonb_build_object('id', p.value->'id', 'team', p.value->'team') order by p.ordinality
      ), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(c.data) = 'array' then c.data else '[]'::jsonb end
      ) with ordinality as p(value, ordinality)
      where jsonb_typeof(p.value) = 'object'
    ) as data
    from data_cache c where c.key = ${playersCacheKey(year)}`;
}

/** Distinct player ids across every saved lineup for a season. */
export function projectPickedPlayerIds(year: number) {
  return sql`
    select distinct slot->>'playerId' as id
    from lineups l
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(l.slots) = 'array' then l.slots else '[]'::jsonb end
    ) slot
    where l.season = ${year} and slot->>'playerId' is not null`;
}

/**
 * The facts a schedule refresh compares a candidate against: each team's id and
 * every game's identity, week, completion and final score. Opponent names,
 * kickoff times and home flags are the bulk of the rows and are never consulted,
 * so they stay in the database. A missing row is a null `data`; a malformed one
 * projects to no teams.
 */
export function projectSchedulePolicyFacts(year: number) {
  return sql`
    select (
      select coalesce(jsonb_agg(jsonb_build_object(
        'teamId', t.value->'teamId',
        'weeklyGames', (
          select coalesce(jsonb_agg(jsonb_build_object(
            'week', g.value->'week', 'isByeWeek', g.value->'isByeWeek', 'gameId', g.value->'gameId',
            'isCompleted', g.value->'isCompleted', 'teamPoints', g.value->'teamPoints',
            'opponentPoints', g.value->'opponentPoints'
          ) order by g.ordinality), '[]'::jsonb)
          from jsonb_array_elements(
            case when jsonb_typeof(t.value->'weeklyGames') = 'array' then t.value->'weeklyGames' else '[]'::jsonb end
          ) with ordinality as g(value, ordinality)
          where jsonb_typeof(g.value) = 'object'
        )
      ) order by t.ordinality), '[]'::jsonb)
      from jsonb_array_elements(
        case when jsonb_typeof(c.data) = 'array' then c.data else '[]'::jsonb end
      ) with ordinality as t(value, ordinality)
      where jsonb_typeof(t.value) = 'object'
    ) as data
    from data_cache c where c.key = ${schedulesCacheKey(year)}`;
}

export function projectTeamSchedule(year: number, team: string) {
  return sql`
    select c.key, c.updated_at as "updatedAt", (
      select coalesce(jsonb_agg(s.value order by s.ordinality), '[]'::jsonb)
      from jsonb_array_elements(c.data) with ordinality as s(value, ordinality)
      where s.value->>'teamName' = ${team}
    ) as data
    from data_cache c where c.key = ${schedulesCacheKey(year)}`;
}

/**
 * Answers the gameday discovery gate without transferring the schedule. Every
 * poll used to download the whole season to decide a boolean, and the polls
 * that then exited on "no active game window" dominated Neon's egress.
 * Kickoffs are still compared in JavaScript so the window rule has one
 * definition; only the timestamps cross the boundary.
 */
export function projectScheduleGate(year: number) {
  const key = schedulesCacheKey(year);
  return sql`
    with teams as materialized (
      select t.value
      from data_cache c
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(c.data) = 'array' then c.data else '[]'::jsonb end
      ) t(value)
      where c.key = ${key}
    ), games as materialized (
      select g.value
      from teams t
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(t.value->'weeklyGames') = 'array'
          then t.value->'weeklyGames' else '[]'::jsonb end
      ) g(value)
    )
    select c.key,
      case when c.key = ${sourceMetadataKey(key)} then c.data end as data,
      to_char(c.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as revision,
      (select count(*) > 0 from teams) as present,
      (exists (select 1 from teams t
          where jsonb_typeof(t.value) is distinct from 'object'
            or jsonb_typeof(t.value->'weeklyGames') is distinct from 'array')
        or exists (select 1 from games g
          where jsonb_typeof(g.value) is distinct from 'object')) as malformed,
      (select coalesce(jsonb_agg(distinct g.value->>'gameDate'), '[]'::jsonb)
        from games g
        where g.value->'isByeWeek' is distinct from 'true'::jsonb
          and g.value->>'gameDate' is not null
          and g.value->>'gameDate' <> '') as kickoffs
    from data_cache c
    where c.key in (${key}, ${sourceMetadataKey(key)})`;
}

/**
 * Compact facts for pick games, filtered inside Postgres. The games cache
 * carries names and logos for every game of the postseason, which scoring and
 * lock checks never need, so only the few fields they use leave the database.
 */
export function projectPickGames(year: number, filter: { ids?: readonly string[]; playoff?: boolean; completed?: boolean; completedOrPlayoff?: boolean } = {}) {
  const conditions = [sql`c.key = ${gamesCacheKey(year)}`];
  if (filter.ids) conditions.push(sql`${JSON.stringify(filter.ids)}::jsonb @> jsonb_build_array(g.value->'id')`);
  if (filter.playoff) conditions.push(sql`jsonb_typeof(g.value->'playoff') = 'string'`);
  if (filter.completed) conditions.push(sql`g.value->'completed' = 'true'::jsonb`);
  if (filter.completedOrPlayoff) conditions.push(sql`(g.value->'completed' = 'true'::jsonb or jsonb_typeof(g.value->'playoff') = 'string')`);
  return sql`
    select jsonb_build_object(
      'id', g.value->'id', 'week', g.value->'week', 'kickoff', g.value->'kickoff',
      'completed', g.value->'completed', 'homePoints', g.value->'homePoints',
      'awayPoints', g.value->'awayPoints', 'playoff', g.value->'playoff',
      'homeId', g.value#>'{home,id}', 'awayId', g.value#>'{away,id}'
    ) as game
    from data_cache c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.data) = 'array' then c.data else '[]'::jsonb end
    ) g(value)
    where ${sql.join(conditions, sql` and `)}`;
}
