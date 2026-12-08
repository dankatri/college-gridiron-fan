import { expect, test } from '@playwright/test';
import { mockApp } from './fixtures';

const team = (id: string, name: string) => ({ id, name, logo: null });
const game = (id: string, kickoff: string, home: ReturnType<typeof team>, away: ReturnType<typeof team>) => ({
  id, week: 14, kickoff, kickoffTbd: false, home, away, homePoints: null, awayPoints: null,
  completed: false, neutralSite: false, playoff: null,
});

test('the bracket follows winners across connected rounds and saves from a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const app = await mockApp(page);
  app.state.seeds = Array.from({ length: 12 }, (_, index) => ({
    ...team(String(index + 1), `Team ${index + 1}`), seed: index + 1,
  }));
  app.state.games = [{
    ...game('cfp-1', '2026-12-19T01:00:00.000Z', team('8', 'Team 8'), team('9', 'Team 9')),
    week: 15, playoff: 'first-round',
  }];
  await page.goto('/');
  await page.getByRole('tab', { name: 'Schedule', exact: true }).click();
  await page.getByRole('button', { name: 'Playoff bracket', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Select game week' })).toContainText('Week 1');

  const board = page.getByRole('region', { name: 'Tournament bracket' });
  const first = board.getByRole('group', { name: 'First Round matchup 1', exact: true });
  const quarter = board.getByRole('group', { name: 'Quarterfinals matchup 1', exact: true });
  const final = board.getByRole('group', { name: 'National Championship', exact: true });
  const firstBox = (await first.boundingBox())!;
  const quarterBox = (await quarter.boundingBox())!;
  expect(quarterBox.x).toBeGreaterThan(firstBox.x + firstBox.width);
  expect(quarterBox.y).toBeCloseTo(firstBox.y);
  expect((await final.boundingBox())!.x).toBeGreaterThan(quarterBox.x);
  expect(await board.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await expect(quarter.getByText('Winner of First Round 1')).toBeAttached();
  await first.getByRole('button', { name: 'Pick Team 9' }).click();
  await quarter.getByRole('button', { name: 'Pick Team 9' }).click();
  await board.getByRole('group', { name: 'Semifinals matchup 1', exact: true })
    .getByRole('button', { name: 'Pick Team 9' }).click();
  await final.getByRole('button', { name: 'Pick Team 9' }).click();
  await page.getByRole('button', { name: 'Save bracket' }).click();
  await expect(page.getByRole('button', { name: 'Save bracket' })).toBeDisabled();
  expect(app.state.bracket.picks).toEqual({ 'r1-3': 9, 'qf-0': 9, 'sf-0': 9, final: 9 });

  await first.getByRole('button', { name: 'Pick Team 8' }).click();
  await expect(final.getByRole('button', { name: 'Pick Team 9' })).toHaveCount(0);
  expect(app.errors).toEqual([]);
});

test('from week 14 members pick game winners instead of players', async ({ page }) => {
  const app = await mockApp(page);
  app.state.games = [
    { ...game('g1', '2026-12-05T17:00:00.000Z', team('1', 'Ohio State'), team('2', 'Michigan')), line: { spread: -6.5, overUnder: 55.5 } },
    game('g2', '2026-12-05T20:00:00.000Z', team('3', 'Georgia'), team('4', 'Georgia Tech')),
  ];
  await page.goto('/');
  await page.getByRole('button', { name: /^Post season/ }).click();
  await page.getByRole('menuitemradio', { name: 'Championship Week', exact: true }).click();

  await expect(page.getByText('Bowls/Post Season: pick the winner of each non-CFP game - each game locks at kickoff')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Game Picks' })).toBeVisible();
  await expect(page.getByText('Available Players')).toHaveCount(0);
  await expect(page.getByText('0 of 2 picked')).toBeVisible();

  // Cards stack the logo above the name and show each side of the spread.
  const michigan = page.getByRole('button', { name: 'Pick Michigan' });
  const logoBox = (await michigan.locator('[aria-hidden="true"]').first().boundingBox())!;
  const nameBox = (await michigan.getByText('Michigan', { exact: true }).boundingBox())!;
  expect(nameBox.y).toBeGreaterThanOrEqual(logoBox.y + logoBox.height - 1);
  await expect(michigan.getByLabel('Spread +6.5')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick Ohio State' }).getByLabel('Spread -6.5')).toBeVisible();
  await expect(page.getByText('O/U 55.5')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick Georgia' }).getByLabel(/^Spread/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Pick Michigan' }).click();
  await expect(page.getByRole('button', { name: 'Pick Michigan' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('1 of 2 picked')).toBeVisible();
  expect(app.state.gamePicks).toEqual({ g1: 'away' });

  await page.getByRole('button', { name: 'Pick Michigan' }).click();
  await expect(page.getByText('0 of 2 picked')).toBeVisible();
  expect(app.state.gamePicks).toEqual({});

  await page.getByRole('button', { name: 'Playoff bracket', exact: true }).click();
  await expect(page.getByText('The playoff bracket opens once the field is set.')).toBeVisible();
  expect(app.errors).toEqual([]);
});

test('Bowls/Post Season groups non-CFP games from every postseason week', async ({ page }) => {
  const app = await mockApp(page);
  app.state.games = [
    { ...game('bowl-late', '2027-01-02T18:00:00.000Z', team('1', 'Late Home'), team('2', 'Late Away')), week: 16 },
    { ...game('cfp', '2026-12-19T01:00:00.000Z', team('3', 'CFP Home'), team('4', 'CFP Away')), week: 15, playoff: 'first-round' },
    { ...game('regular', '2026-11-28T18:00:00.000Z', team('5', 'Regular Home'), team('6', 'Regular Away')), week: 13 },
    { ...game('bowl-early', '2026-12-12T18:00:00.000Z', team('7', 'Early Home'), team('8', 'Early Away')), week: 15 },
  ];
  await page.goto('/');
  await page.getByRole('button', { name: 'Bowls/Post Season', exact: true }).click();
  await expect(page.getByText('0 of 2 picked')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick CFP Home' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pick Regular Home' })).toHaveCount(0);
  const early = page.getByRole('button', { name: 'Pick Early Home' });
  const late = page.getByRole('button', { name: 'Pick Late Home' });
  expect((await early.boundingBox())!.y).toBeLessThan((await late.boundingBox())!.y);
  await late.click();
  await expect(late).toHaveAttribute('aria-pressed', 'true');
  expect(app.state.gamePicks).toEqual({ 'bowl-late': 'home' });
  await page.getByRole('button', { name: 'Playoff bracket', exact: true }).click();
  await page.getByRole('button', { name: 'Bowls/Post Season', exact: true }).click();
  await expect(late).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back to lineup', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Set Lineup', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'W1', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Bowls/Post Season', exact: true }).click();
  await page.getByRole('tab', { name: 'W2', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Set Lineup', exact: true })).toBeVisible();
  expect(app.errors).toEqual([]);
});
