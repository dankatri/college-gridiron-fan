import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bracketPicks } from '../../src/server/schema';
import { writeLateBracketPick, writeOriginalBracket } from '../../src/server/bracket-storage';
import { SEASON_YEAR } from '../../src/lib/season-config';
import { fixture, isolatedDatabaseURL } from './fixture';

test('late writes preserve originals and reject surviving picks and expired deadlines', async t => {
  const f = await fixture(t, isolatedDatabaseURL());
  const owner = { leagueId: f.leagueId, userId: f.userId, season: SEASON_YEAR };
  const future = new Date(Date.now() + 3_600_000).toISOString();
  const past = new Date(Date.now() - 3_600_000).toISOString();
  const picks = { 'r1-3': 8, 'qf-0': 8, 'qf-1': 4 };
  await f.run(async tx => {
    assert.equal((await tx.execute(writeOriginalBracket(owner, picks, { winnerScore: 31, loserScore: 24 }, future))).rows.length, 1);
    const [before] = await tx.select().from(bracketPicks);
    assert.deepEqual(before.latePicks, {});
    assert.equal((await tx.execute(writeLateBracketPick(owner, 'qf-0', { gameId: 'a', seed: 9 }, [1, 9], future))).rows.length, 1);
    assert.equal((await tx.execute(writeLateBracketPick(owner, 'qf-1', { gameId: 'b', seed: 12 }, [4, 12], future))).rows.length, 0);
    assert.equal((await tx.execute(writeLateBracketPick(owner, 'qf-0', { gameId: 'a', seed: 1 }, [1, 9], past))).rows.length, 0);
    assert.equal((await tx.execute(writeLateBracketPick(owner, 'qf-2', { gameId: 'c', seed: 2 }, [2, 7], future))).rows.length, 1);
    assert.equal((await tx.execute(writeOriginalBracket(owner, {}, null, past))).rows.length, 0);
    const [after] = await tx.select().from(bracketPicks);
    assert.deepEqual(after.picks, picks);
    assert.deepEqual(after.updatedAt, before.updatedAt);
    assert.equal(after.finalWinnerScore, 31);
    assert.equal(after.finalLoserScore, 24);
    assert.deepEqual(after.latePicks, { 'qf-0': { gameId: 'a', seed: 9 }, 'qf-2': { gameId: 'c', seed: 2 } });

    assert.equal((await tx.execute(writeLateBracketPick({ ...owner, userId: f.ownerId }, 'qf-0', { gameId: 'a', seed: 1 }, [1, 9], future))).rows.length, 1);
    const lateOnly = (await tx.select().from(bracketPicks)).find(row => row.userId === f.ownerId);
    assert.deepEqual(lateOnly?.picks, {});
    assert.deepEqual(lateOnly?.latePicks, { 'qf-0': { gameId: 'a', seed: 1 } });
  });
});
