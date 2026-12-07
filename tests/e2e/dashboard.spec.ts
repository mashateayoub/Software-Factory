import { expect, test, type Page } from '@playwright/test';

/** Scopes are unique per test so file ownership never makes tasks wait on each other. */
const spec = (title: string, scope: string, extra: Record<string, unknown> = {}) => ({
  title,
  objective: `${title}: do the work`,
  acceptanceCriteria: ['done'],
  allowedPaths: [`${scope}/**`],
  ...extra,
});

async function projectId(page: Page): Promise<string> {
  const projects = (await (await page.request.get('/projects')).json()) as Array<{
    id: string;
    name: string;
  }>;
  return projects.find((p) => p.name === 'E2E line')!.id;
}

const station = (page: Page, name: string) =>
  page.locator('.station').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) });
const approvalCard = (page: Page, title: string) => page.locator('.approval').filter({ hasText: title });

test.beforeEach(async ({ page }) => {
  await page.goto('/ui/');
  await expect(page.locator('.feed-lamp')).toHaveText(/live/i);
});

test('specify, run, review and approve-and-merge a task from the dashboard', async ({ page }) => {
  await page.getByRole('button', { name: 'New task' }).click();
  const sheet = page.getByRole('dialog', { name: 'Specify a task' });
  await sheet.getByLabel('Title').fill('Ledger core');
  await sheet.getByLabel('Objective').fill('Introduce the ledger core');
  await sheet.getByLabel(/Acceptance criteria/).fill('module exists');
  await sheet.getByLabel(/File scope/).fill('core/**');
  await sheet.getByRole('button', { name: 'Create task' }).click();

  // The drawer opens on the new task; it waits in the Queue.
  const drawer = page.getByRole('dialog', { name: /TASK-\d+ Ledger core/ });
  await expect(drawer.getByText('ready', { exact: true })).toBeVisible();
  await expect(station(page, 'Queue').getByRole('button', { name: /Ledger core/ })).toBeVisible();

  // Run it: the job worker implements, the gates and the cross-provider review pass, live updates move the token.
  await drawer.getByRole('button', { name: 'Run' }).click();
  await expect(station(page, 'Gate').getByRole('button', { name: /Ledger core/ })).toBeVisible();
  await drawer.getByRole('tab', { name: 'diff' }).click();
  await expect(drawer.getByText(/core\/factory-mock-.*\.txt/)).toBeVisible();
  await drawer.getByRole('tab', { name: 'review' }).click();
  await expect(drawer.getByText('approved', { exact: true })).toBeVisible();
  await drawer.getByRole('button', { name: 'Close task' }).click();

  // A quick click on the lever never approves.
  const card = approvalCard(page, 'Ledger core');
  const lever = card.getByRole('button', { name: /Approve & merge \(press and hold\)/ });
  await lever.click();
  await page.waitForTimeout(1500);
  await expect(card).toBeVisible();

  // A full press-and-hold approves; the merge job completes the task.
  const box = (await lever.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1300);
  await page.mouse.up();
  await expect(card).toHaveCount(0);
  await expect(station(page, 'Done').getByRole('button', { name: /Ledger core/ })).toBeVisible();
  await expect(page.locator('.log__list')).toContainText(/merged .* via fast-forward/);
});

test('approve with the keyboard, and reject with a reason', async ({ page }) => {
  const pid = await projectId(page);
  for (const [title, scope] of [
    ['Keyboard approval', 'kbd'],
    ['Rejected change', 'rej'],
  ] as const) {
    const t = await (
      await page.request.post('/tasks', { data: { projectId: pid, ...spec(title, scope) } })
    ).json();
    await page.request.post(`/tasks/${t.id}/run`, { data: { wait: true } });
  }
  await page.reload();

  const kbd = approvalCard(page, 'Keyboard approval');
  await kbd.getByRole('checkbox', { name: /merge after approval/ }).uncheck();
  const lever = kbd.getByRole('button', { name: /Approve \(press and hold\)/ });
  await lever.focus();
  await page.keyboard.down('Space');
  await page.waitForTimeout(1300);
  await page.keyboard.up('Space');
  await expect(kbd).toHaveCount(0);
  await expect(
    station(page, 'Gate').getByRole('button', { name: /Keyboard approval, approved/ }),
  ).toBeVisible();

  const rej = approvalCard(page, 'Rejected change');
  await rej.getByRole('button', { name: 'Reject…' }).click();
  await rej.getByLabel('Reason for rejection').fill('scope is wrong');
  await rej.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(rej).toHaveCount(0);
  await expect(
    station(page, 'Queue').getByRole('button', { name: /Rejected change, blocked/ }),
  ).toBeVisible();
});

test('import a task graph, see it on the network map, and refuse a cycle', async ({ page }) => {
  await page.getByRole('button', { name: 'Import graph' }).click();
  const sheet = page.getByRole('dialog', { name: 'Import a task graph' });
  const graph = {
    tasks: [
      { ref: 'db', ...spec('Graph storage', 'g-db') },
      { ref: 'api', ...spec('Graph API', 'g-api'), dependsOn: ['db'] },
      { ref: 'ui', ...spec('Graph screens', 'g-ui'), dependsOn: ['api'] },
    ],
  };
  await sheet.getByLabel('Graph JSON').fill(JSON.stringify(graph));
  await sheet.getByRole('button', { name: 'Create tasks' }).click();
  await expect(sheet.getByRole('table', { name: 'Created tasks' }).getByRole('row')).toHaveCount(4);

  const cycle = {
    tasks: [
      { ref: 'a', ...spec('Loop A', 'la'), dependsOn: ['b'] },
      { ref: 'b', ...spec('Loop B', 'lb'), dependsOn: ['a'] },
    ],
  };
  await sheet.getByLabel('Graph JSON').fill(JSON.stringify(cycle));
  await sheet.getByRole('button', { name: 'Create tasks' }).click();
  await expect(sheet.getByRole('alert')).toHaveText(/dependency cycle: a → b → a/);
  await sheet.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'network' }).click();
  const map = page.getByRole('img', { name: /dependencies/ });
  await expect(map.locator('.rail--danger')).toHaveCount(2); // db→api, api→ui: prerequisites not completed
  await map.getByRole('button', { name: /Graph API, blocked/ }).click();
  await expect(page.getByRole('dialog', { name: /Graph API/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'line' }).click();
});

test('project settings: budget and auto-run', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  const sheet = page.getByRole('dialog', { name: 'E2E line' });
  await sheet.getByLabel(/Budget \(USD\)/).fill('5');
  await sheet.getByLabel(/Budget \(tokens\)/).fill('250000');
  await sheet.getByRole('checkbox', { name: /Auto-run/ }).check();
  await sheet.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('group', { name: 'Budget usage' })).toContainText('/ $5.00');
  await expect(page.getByRole('group', { name: 'Budget usage' })).toContainText('/ 250k tok');
  await expect(page.locator('.masthead__meta')).toContainText('auto-run');

  // With auto-run on, a new READY task starts by itself and reaches the gate.
  const pid = await projectId(page);
  await page.request.post('/tasks', { data: { projectId: pid, ...spec('Auto started', 'auto') } });
  await expect(station(page, 'Gate').getByRole('button', { name: /Auto started/ })).toBeVisible();
});
