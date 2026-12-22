import { expect, test, type Page } from '@playwright/test';

function makeGarden(name = 'Test Garden', withPlanting = true) {
  const bed = {
    id: 'f-bed1',
    kind: 'bed',
    name: 'Veg Bed',
    footprint: [
      [1000, 1000],
      [4000, 1000],
      [4000, 2200],
      [1000, 2200],
    ],
  };
  return {
    schemaVersion: 29,
    name,
    latitude: 52.5,
    longitude: -1.5,
    northRotationDeg: 0,
    boundary: [
      [0, 0],
      [6000, 0],
      [6000, 5000],
      [0, 5000],
    ],
    features: [bed],
    plantings: withPlanting
      ? [
          {
            id: 'p-tom1',
            plantId: 'tomato',
            featureId: 'f-bed1',
            x: 2000,
            y: 1600,
            layout: 'single',
          },
        ]
      : [],
    wishlist: [],
    jobsDone: [],
    notes: [],
  };
}

async function seedStorage(page: Page, garden = makeGarden(), prefs: Record<string, unknown> = {}) {
  const today = new Date().toISOString().slice(0, 10);
  await page.addInitScript(
    ({ gardenData, prefsData, day }) => {
      if (localStorage.getItem('garden-planner:gardens')) return;
      const id = 'g-e2e';
      localStorage.setItem(
        'garden-planner:gardens',
        JSON.stringify({
          open: id,
          gardens: [{ id, name: gardenData.name, openedAt: `${day}T12:00:00Z` }],
        }),
      );
      localStorage.setItem(`garden-planner:garden:${id}`, JSON.stringify(gardenData));
      localStorage.setItem('garden-planner:user-plants', '[]');
      localStorage.setItem(
        'garden-planner:prefs',
        JSON.stringify({
          onboarded: true,
          welcomedOn: day,
          seenTips: true,
          lastView: 'home',
          ...prefsData,
        }),
      );
    },
    { gardenData: garden, prefsData: prefs, day: today },
  );
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

test('phone: onboarding finishes cleanly onto Today with no horizontal overflow', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('');
  await expect(page.getByRole('button', { name: 'Skip' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).first().click();
  await expect(page.locator('h1')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('phone: Undo toast does not collapse the page', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStorage(page, makeGarden('Toast Test', true));
  await page.goto('#/harvests');
  await expect(page.getByRole('heading', { name: 'Harvests' })).toBeVisible();
  await page.getByRole('button', { name: 'Save picking' }).click();
  await expect(page.locator('.toast')).toBeVisible();
  await expect(page.locator('.toast-undo')).toBeVisible();
  const width = await page.locator('main.screen').evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeGreaterThanOrEqual(320);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('desktop: variety on a planting carries into Harvests with kg/g, lb & oz, and count', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Notebook Plot', true));
  await page.goto('#/garden');
  await page.getByRole('button', { name: 'List of beds and plants' }).first().click();
  await page.locator('.plan-list-beds .link-btn').first().click();
  const variety = page.getByLabel('Variety');
  await expect(variety).toBeVisible();
  await variety.fill('Sungold');
  await variety.blur();
  await expect(page.getByRole('heading', { name: 'Tomato (Sungold)' })).toBeVisible();

  await page.goto('#/harvests');
  await expect(page.getByRole('heading', { name: 'Harvests' })).toBeVisible();
  await page.getByRole('radio', { name: /Weight/ }).click();
  await page.getByLabel('g', { exact: true }).fill('500');
  await page.getByRole('button', { name: 'Save picking' }).click();

  await page.getByRole('radio', { name: 'Count' }).click();
  await page.getByLabel('How many').fill('4');
  await page.getByRole('button', { name: 'Save picking' }).click();

  await expect(page.locator('.harvest-crops').getByText(/Sungold/)).toBeVisible();
  await expect(page.locator('.harvest-crops').getByText(/500 g/)).toBeVisible();
  await expect(page.locator('.harvest-crops').getByText(/4 picked/)).toBeVisible();

  await page.getByRole('radio', { name: 'lb & oz' }).click();
  await expect(page.locator('.harvest-crops').getByText(/1 lb 2 oz/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('desktop: every lazy-loaded route opens with an h1 and no errors', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Route Check', true));
  const routes = ['#/today', '#/garden', '#/shed', '#/plants', '#/harvests', '#/journal', '#/month', '#/settings'];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('h1').first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('desktop: restoring a backup persists across reload', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Original Plot', false));
  await page.goto('#/settings');
  const backup = JSON.stringify({
    app: 'garden-planner',
    schemaVersion: 29,
    exportedAt: '2026-12-22T12:00:00.000Z',
    garden: makeGarden('Restored Allotment', false),
    userPlants: [],
  });
  await page.locator('input[type="file"][accept*="json"]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backup),
  });
  await page.locator('.restore-choice button').first().click();
  await expect(page.getByText(/Added "Restored Allotment"/)).toBeVisible();
  await page.reload();
  await page.goto('#/today');
  await expect(page.getByText('Restored Allotment').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone: extra large text and high contrast stay free of horizontal overflow', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStorage(page, makeGarden('Contrast Plot', true), { textSize: 'xlarge', look: 'contrast' });
  for (const route of ['#/today', '#/garden']) {
    await page.goto(route);
    await expect(page.locator('h1').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(2);
  }
  expect(errors).toEqual([]);
});
