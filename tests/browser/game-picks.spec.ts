import { expect, test } from '@playwright/test';
import { mockApp } from './fixtures';

const team = (id: string, name: string) => ({ id, name, logo: null });
const game = (id: string, kickoff: string, home: ReturnType<typeof team>, away: ReturnType<typeof team>) => ({
  id, week: 14, kickoff, kickoffTbd: false, home, away, homePoints: null, awayPoints: null,
  completed: false, neutralSite: false, playoff: null,
});

test('from week 14 members pick game winners instead of players', async ({ page }) => {
  const app = await mockApp(page);
  app.state.games = [
    game('g1', '2026-12-05T17:00:00.000Z', team('1', 'Ohio State'), team('2', 'Michigan')),
    game('g2', '2026-12-05T20:00:00.000Z', team('3', 'Georgia'), team('4', 'Georgia Tech')),
  ];
  await page.goto('/');
  await page.getByRole('button', { name: /^Post season/ }).click();
  await page.getByRole('menuitemradio', { name: 'Championship Week', exact: true }).click();

  await expect(page.getByText('Week 14: pick the winner of each game - each game locks at kickoff')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Game Picks' })).toBeVisible();
  await expect(page.getByText('Available Players')).toHaveCount(0);
  await expect(page.getByText('0 of 2 picked')).toBeVisible();

  await page.getByRole('button', { name: 'Pick Michigan' }).click();
  await expect(page.getByRole('button', { name: 'Pick Michigan' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('1 of 2 picked')).toBeVisible();
  expect(app.state.gamePicks).toEqual({ g1: 'away' });

  await page.getByRole('button', { name: 'Pick Michigan' }).click();
  await expect(page.getByText('0 of 2 picked')).toBeVisible();
  expect(app.state.gamePicks).toEqual({});

  await page.getByRole('tab', { name: 'Playoff bracket' }).click();
  await expect(page.getByText('The playoff bracket opens once the field is set.')).toBeVisible();
  expect(app.errors).toEqual([]);
});
