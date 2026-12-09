import { integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

export const dataCache = pgTable('data_cache', {
  key: text('key').primaryKey(),
  data: jsonb('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  avatarUrl: text('avatar_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  tokenHash: text('token_hash').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const webauthnCredentials = pgTable('webauthn_credentials', {
  credentialId: text('credential_id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const leagues = pgTable('leagues', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  ownerId: uuid('owner_id')
    .notNull()
    .references(() => users.id),
  season: integer('season').notNull(),
  joinCode: text('join_code').notNull().unique(),
  maxMembers: integer('max_members').notNull().default(8),
  isPublic: integer('is_public').notNull().default(0),
  allowLateJoins: integer('allow_late_joins').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const leagueMembers = pgTable(
  'league_members',
  {
    leagueId: uuid('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.leagueId, table.userId] }),
  }),
);

export const lineups = pgTable(
  'lineups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leagueId: uuid('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    week: integer('week').notNull(),
    slots: jsonb('slots')
      .$type<{ slotIndex: number; position: string; playerId: string | null }[]>()
      .notNull(),
    projectedPoints: text('projected_points').default('0'),
    actualPoints: text('actual_points'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    uniqueLineup: unique().on(table.leagueId, table.userId, table.season, table.week),
  }),
);

export const playerUsage = pgTable(
  'player_usage',
  {
    leagueId: uuid('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    playerId: text('player_id').notNull(),
    timesUsed: integer('times_used').notNull().default(0),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.leagueId, table.userId, table.season, table.playerId] }),
  }),
);

/**
 * Records every lineup change a league owner makes on a member's behalf, so
 * members can see who altered their team and when.
 */
export const lineupAuditLog = pgTable('lineup_audit_log', {
  id: uuid('id').defaultRandom().primaryKey(),
  leagueId: uuid('league_id')
    .notNull()
    .references(() => leagues.id, { onDelete: 'cascade' }),
  subjectUserId: uuid('subject_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  season: integer('season').notNull(),
  week: integer('week').notNull(),
  previousSlots: jsonb('previous_slots').$type<{ slotIndex: number; position: string; playerId: string | null }[]>(),
  newSlots: jsonb('new_slots')
    .$type<{ slotIndex: number; position: string; playerId: string | null }[]>()
    .notNull(),
  reason: text('reason'),
  wasLocked: integer('was_locked').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/** One winner pick per member per game, from week 13 on. */
export const gamePicks = pgTable(
  'game_picks',
  {
    leagueId: uuid('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    gameId: text('game_id').notNull(),
    week: integer('week').notNull(),
    pick: text('pick').$type<'home' | 'away'>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.leagueId, table.userId, table.season, table.gameId] }),
  }),
);

/** A member's playoff bracket: picks are slot id -> seed, plus the tie-breaker. */
export const bracketPicks = pgTable(
  'bracket_picks',
  {
    leagueId: uuid('league_id')
      .notNull()
      .references(() => leagues.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    season: integer('season').notNull(),
    picks: jsonb('picks').$type<Record<string, number>>().notNull(),
    latePicks: jsonb('late_picks').$type<import('../lib/playoff-bracket').LateBracketPicks>().notNull().default({}),
    finalWinnerScore: integer('final_winner_score'),
    finalLoserScore: integer('final_loser_score'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.leagueId, table.userId, table.season] }),
  }),
);
