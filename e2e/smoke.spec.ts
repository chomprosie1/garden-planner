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

test('desktop and phone: Plot Studio opens on #/garden with Isometric, Top-down, Walk, inline resize, and dock drop', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Plot Studio Test', true));
  await page.goto('#/garden');
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeEnabled({ timeout: 15000 });
  await expect(page.getByRole('button', { name: 'Isometric' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Top-down' }).click();
  await expect(page.getByRole('button', { name: 'Top-down' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Walk' }).click();
  await expect(page.getByRole('button', { name: 'Walk' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Top-down' }).click();

  // Select Veg Bed via List of beds and plants, edit inline edge dimension, and Undo
  await page.getByRole('button', { name: 'List of beds and plants' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /Veg Bed/ }).first().click();
  const dim = page.getByRole('button', { name: /Size 3 m/ });
  await expect(dim).toBeVisible();
  await dim.click();
  const input = page.locator('.plot-dim-form input');
  await input.fill('3.2');
  await input.press('Enter');
  await expect(page.getByRole('button', { name: /Size 3\.2 m/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /Size 3 m/ })).toBeVisible();

  // Drop a new raised bed from the dock
  await page.getByRole('button', { name: 'Beds and pots' }).click();
  await page.getByRole('button', { name: /Raised bed/ }).first().click();
  await expect(page.getByText(/Bed.* added\./)).toBeVisible();

  // Mobile layout check
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('desktop and phone: Bed Focus shows 12-month Relay timeline and adds a follow-on crop with Undo', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Relay Plot', true));
  await page.goto('#/garden');
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeEnabled({ timeout: 15000 });
  await page.getByRole('button', { name: 'List of beds and plants' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /Veg Bed/ }).first().click();
  await page.getByRole('button', { name: 'Focus bed' }).click();
  await expect(page.getByText('Bed focus')).toBeVisible();
  await expect(page.getByRole('region', { name: /12-month relay timeline/i })).toBeVisible();
  await page.locator('.relay-gap').first().click();
  const addBtn = page.getByRole('button', { name: 'Add to strip' }).first();
  if (await addBtn.isVisible().catch(() => false)) {
    await addBtn.click();
    await expect(page.locator('.toast')).toBeVisible();
    await page.locator('.toast-undo').click();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('phone: every main route opens cleanly at 390x844 with no horizontal overflow', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await seedStorage(page, makeGarden('Mobile Routes', true));
  const routes = ['#/today', '#/garden', '#/shed', '#/plants', '#/harvests', '#/journal', '#/month', '#/settings'];
  for (const route of routes) {
    await page.goto(route);
    await expect(page.locator('h1').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, route).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});

test('desktop: Plot Studio selection HUD edits edging, rotates, duplicates, deletes with Undo, and shows BedPanel', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('HUD Test', true));
  await page.goto('#/garden');
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeEnabled({ timeout: 15000 });
  await page.getByRole('button', { name: 'List of beds and plants' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /Veg Bed/ }).first().click();

  const hud = page.locator('.plot-hud');
  await expect(hud).toBeVisible();
  await expect(hud.getByText('Veg Bed')).toBeVisible();
  await expect(page.locator('.inspector').getByText('Growing here')).toBeVisible();

  await hud.getByRole('button', { name: 'No edge' }).click();
  await expect(hud.getByRole('button', { name: 'Edge: Timber' })).toBeVisible();
  await hud.getByRole('button', { name: 'Turn 15 degrees' }).click();
  await hud.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.locator('.toast')).toContainText('Copied.');
  await hud.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.toast')).toBeVisible();
  await page.locator('.toast-undo').click();
  expect(errors).toEqual([]);
});

test('desktop: Plot Studio Boundary dialog applies an L-shape garden boundary and supports Undo', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Boundary Test', true));
  await page.goto('#/garden');
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeEnabled({ timeout: 15000 });

  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Set boundary shape…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set garden boundary shape' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: 'L-shape' }).click();
  await dialog.getByLabel('Width (m)', { exact: true }).fill('9');
  await dialog.getByLabel('Depth (m)', { exact: true }).fill('7');
  await dialog.getByRole('button', { name: 'Set boundary' }).click();
  await expect(dialog).not.toBeVisible();
  const toastUndo = page.locator('.toast-undo');
  await expect(toastUndo).toBeVisible();
  await toastUndo.click();
  expect(errors).toEqual([]);
});

test('desktop and phone: Bed Focus zone painter places a crop in a strip and returns cleanly', async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedStorage(page, makeGarden('Painter Test', true));
  await page.goto('#/garden');
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeEnabled({ timeout: 15000 });
  await page.getByRole('button', { name: 'List of beds and plants' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /Veg Bed/ }).first().click();
  await page.getByRole('button', { name: 'Focus bed' }).click();

  const kinds = page.getByRole('radiogroup', { name: 'Zone shape' });
  for (const label of ['Row', 'Block', 'Spot', 'Strip']) {
    const radio = kinds.getByRole('radio', { name: label });
    await radio.click();
    await expect(radio).toHaveAttribute('aria-checked', 'true');
  }
  await page.getByPlaceholder('Find a plant to drop in').fill('Radish');
  await page.locator('.bed-focus-plants').getByRole('button', { name: 'Radish', exact: true }).click();
  await expect(page.locator('.toast')).toContainText(/Radish placed in/);
  await page.locator('.toast-undo').click();

  await page.getByRole('button', { name: 'Back to plot' }).click();
  await expect(page.getByRole('button', { name: 'Isometric' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});
