import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { richDesign, richProduct } from '../support/rich-design.js';
import { gitIn } from '../support/run.js';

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

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const card = (page: Page, column_: string, title: string) =>
  column(page, column_).getByRole('button', { name: new RegExp(title) });
const approval = (page: Page, title: string) =>
  page.getByRole('article', { name: new RegExp(`Approval for .*${title}`) });

test.beforeEach(async ({ page }) => {
  await page.goto('/ui/');
  await expect(page.getByLabel(/Event stream: Live/)).toBeVisible();
});

test('specify, run, review, approve and merge a task from the dashboard', async ({ page }) => {
  await page.getByRole('button', { name: 'New task' }).click();
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await dialog.getByLabel('Title').fill('Ledger core');
  await dialog.getByLabel('Objective').fill('Introduce the ledger core');
  await dialog.getByLabel('Acceptance criteria').fill('module exists');
  await dialog.getByLabel('File scope').fill('core/**');
  await dialog.getByRole('button', { name: 'Create task' }).click();

  // The task sheet opens on the new task; it waits in the Backlog.
  const sheet = page.getByRole('dialog', { name: 'Ledger core' });
  await expect(sheet.getByText('Ready', { exact: true })).toBeVisible();
  await expect(card(page, 'Backlog', 'Ledger core')).toBeVisible();

  // Run: the worker implements, gates and the cross-provider review pass; live updates move the card.
  await sheet.getByRole('button', { name: 'Run' }).click();
  await expect(card(page, 'Approval', 'Ledger core')).toBeVisible();
  await sheet.getByRole('tab', { name: /Changes/ }).click();
  await expect(sheet.getByText(/core\/factory-mock-.*\.txt/)).toBeVisible();
  await sheet.getByRole('tab', { name: 'Review' }).click();
  await expect(sheet.getByText('approved', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // Opening the confirmation and cancelling never approves.
  const item = approval(page, 'Ledger core');
  await expect(item.getByRole('list', { name: 'Warnings' })).toContainText('no test command configured');
  await expect(item).toContainText('approved, no findings');
  await item.getByRole('button', { name: 'Approve' }).click();
  const confirm = page.getByRole('alertdialog', { name: /Approve TASK-\d+\?/ });
  await expect(confirm).toContainText('binds to this exact commit');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForTimeout(1000);
  await expect(item).toBeVisible();

  // Confirming approves; the merge job completes the task.
  await item.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve and merge' }).click();
  await expect(item).toHaveCount(0);
  await expect(card(page, 'Done', 'Ledger core')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Activity' })).toContainText(/merged .* via fast-forward/);
});

test('a task that waits for a usage limit says so, and a person can try it now', async ({ page }) => {
  await page.request.post('/tasks', {
    data: { projectId: await projectId(page), ...spec('Waits for a usage limit', 'limited') },
  });
  await card(page, 'Backlog', 'Waits for a usage limit').click();
  const sheet = page.getByRole('dialog', { name: 'Waits for a usage limit' });

  // Planning can be chosen until the task runs.
  await sheet.getByRole('combobox', { name: 'Planning' }).click();
  await page.getByRole('option', { name: 'None' }).click();
  await expect(sheet.getByRole('combobox', { name: 'Planning' })).toHaveText('None');
  await expect(sheet.getByText(/planning changed from auto to none/)).toBeVisible();

  await sheet.getByRole('button', { name: 'Run' }).click();
  await expect(sheet.getByText(/Waiting for .+ until .*\d{2}:\d{2}\. It continues by itself/)).toBeVisible();
  await expect(card(page, 'In progress', 'Waits for a usage limit')).toContainText('Waiting for');
  await expect(sheet.getByRole('combobox', { name: 'Planning' })).toHaveCount(0);

  await sheet.getByRole('button', { name: 'Try now' }).click();
  await expect(card(page, 'Approval', 'Waits for a usage limit')).toBeVisible();
  await expect(sheet.getByText(/It continues by itself/)).toHaveCount(0);
});

test('approve without merging, and reject with a reason', async ({ page }) => {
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

  const kbd = approval(page, 'Keyboard approval');
  await kbd.getByRole('button', { name: 'Approve' }).focus();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('checkbox', { name: 'Merge after approval' }).uncheck();
  await confirm.getByRole('button', { name: 'Approve', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(kbd).toHaveCount(0);
  await expect(column(page, 'Approval').getByRole('button', { name: /Keyboard approval/ })).toContainText(
    'Approved',
  );

  const rej = approval(page, 'Rejected change');
  await rej.getByRole('button', { name: 'Reject', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /Reject TASK-/ });
  await dialog.getByLabel('Reason').fill('scope is wrong');
  await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(rej).toHaveCount(0);
  await expect(card(page, 'Backlog', 'Rejected change')).toContainText('Blocked');

  // Retry with direction for the agents: recorded, and the task is ready for a new run.
  await card(page, 'Backlog', 'Rejected change').click();
  const sheet = page.getByRole('dialog', { name: 'Rejected change' });
  await sheet.getByRole('button', { name: 'Retry' }).click();
  const retry = page.getByRole('dialog', { name: /Retry TASK-/ });
  await retry.getByLabel('Direction for the agents (optional)').fill('keep to the original scope');
  await retry.getByRole('button', { name: 'Retry' }).click();
  await expect(retry).toHaveCount(0);
  await expect(sheet.getByText('Ready', { exact: true })).toBeVisible();
  await expect(sheet.getByText('#2, 0 repair cycles')).toBeVisible();
});

test('import a task graph, see it in the dependency view, and refuse a cycle', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Import task graph' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import task graph' });
  const graph = {
    tasks: [
      { ref: 'db', ...spec('Graph storage', 'g-db') },
      { ref: 'api', ...spec('Graph API', 'g-api'), dependsOn: ['db'] },
      { ref: 'ui', ...spec('Graph screens', 'g-ui'), dependsOn: ['api'] },
    ],
  };
  await dialog.getByLabel('Graph JSON').fill(JSON.stringify(graph));
  await dialog.getByRole('button', { name: 'Create tasks' }).click();
  await expect(dialog.getByRole('table', { name: 'Created tasks' }).getByRole('row')).toHaveCount(4);

  const cycle = {
    tasks: [
      { ref: 'a', ...spec('Loop A', 'la'), dependsOn: ['b'] },
      { ref: 'b', ...spec('Loop B', 'lb'), dependsOn: ['a'] },
    ],
  };
  await dialog.getByLabel('Graph JSON').fill(JSON.stringify(cycle));
  await dialog.getByRole('button', { name: 'Create tasks' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(/dependency cycle: a → b → a/);
  await dialog.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('tab', { name: 'Dependencies' }).click();
  const map = page.getByRole('img', { name: /dependencies/ });
  await expect(map.locator('path[data-state="waiting"]')).toHaveCount(2);
  await map.getByRole('button', { name: /Graph API, blocked/ }).click();
  await expect(page.getByRole('dialog', { name: 'Graph API' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Board' }).click();
});

test('a check that failed on the pull request is shown with the end of its log', async ({ page }) => {
  const task = (await (
    await page.request.post('/tasks', {
      data: { projectId: await projectId(page), ...spec('Pipeline log', 'pipeline-log') },
    })
  ).json()) as { id: string };
  // The end-to-end project has no code host; everything but the failure is the real answer.
  await page.route(`**/tasks/${task.id}`, async (route) => {
    const response = await route.fetch();
    const pipelineFailures = [
      {
        runNumber: 1,
        checks: 'quality',
        pullRequest: 'https://github.com/o/r/pull/1',
        log: 'Check "quality" failed\n<b>expected 6 got 5</b>',
      },
    ];
    await route.fulfill({ response, json: { ...(await response.json()), pipelineFailures } });
  });
  await card(page, 'Backlog', 'Pipeline log').click();
  const sheet = page.getByRole('dialog', { name: 'Pipeline log' });
  await sheet.getByRole('tab', { name: 'Review' }).click();
  const log = sheet.getByText('<b>expected 6 got 5</b>');
  await expect(log).toBeHidden();
  await sheet.getByText('Run 1 failed on the pull request: quality').click();
  await expect(log).toBeVisible();
});

test('one finding of a scan is accepted with a reason and a date, seen in the project, and withdrawn', async ({
  page,
}) => {
  await page.request.post('/tasks', {
    data: { projectId: await projectId(page), ...spec('Known finding', 'known-finding') },
  });
  await card(page, 'Backlog', 'Known finding').click();
  const sheet = page.getByRole('dialog', { name: 'Known finding' });
  const findings = sheet.getByRole('region', { name: 'Scanner findings' });
  await expect(findings.getByRole('listitem')).toHaveCount(2);
  await findings.getByRole('button', { name: 'Accept CVE-2026-1 in postgres:16-alpine' }).click();
  await findings.getByLabel('Why this is acceptable').fill('gosu never opens a TLS connection');
  await expect(findings.getByLabel('Last day')).not.toHaveValue('');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/accept.png` });
  await findings.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(findings.getByText(/Accepted by .* gosu never opens a TLS connection/)).toBeVisible();
  // The other one still needs a decision of its own.
  await expect(findings.getByRole('button', { name: /^Accept CVE-2026-2/ })).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/accepted.png` });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Maintain' }).click();
  await page.getByRole('tab', { name: 'Security' }).click();
  const list = page.getByRole('list', { name: 'Accepted findings' });
  await expect(list).toContainText('gosu never opens a TLS connection');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/list.png` });
  await list.getByRole('button', { name: /^Withdraw CVE-2026-1/ }).click();
  await expect(list).toHaveCount(0);
});

test('project settings: budget and auto-run', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Project settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Project settings' });
  await dialog.getByLabel('Budget (USD)').fill('5');
  await dialog.getByLabel('Budget (tokens)').fill('250000');
  await dialog.getByRole('switch', { name: 'Auto-run' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  const budget = page.getByRole('group', { name: 'Budget usage' });
  await expect(budget).toContainText('of $5.00');
  await expect(budget).toContainText('of 250k tokens');

  // With auto-run on, a new READY task starts by itself and reaches approval.
  const pid = await projectId(page);
  await page.request.post('/tasks', { data: { projectId: pid, ...spec('Auto started', 'auto') } });
  await expect(card(page, 'Approval', 'Auto started')).toBeVisible();
});

test('project settings: security scans are saved and shown again', async ({ page }) => {
  const open = async () => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Project settings' }).click();
    return page.getByRole('dialog', { name: 'Project settings' });
  };
  const choose = async (label: string, option: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  let dialog = await open();
  await expect(dialog.getByRole('combobox', { name: 'Dependency scan', exact: true })).toContainText('Off');
  await expect(dialog.getByText(/Sends package names and versions to api.osv.dev/)).toBeVisible();
  await choose('Dependency scan', 'Block');
  await choose('Dependency scan minimum severity', 'medium and up');
  // The dialog scrolls on a small screen, so Save stays within reach.
  await page.setViewportSize({ width: 375, height: 600 });
  await dialog.getByRole('button', { name: 'Save' }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeInViewport();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  await page.setViewportSize({ width: 1280, height: 720 });
  const pid = await projectId(page);
  const saved = (await (await page.request.get(`/projects/${pid}`)).json()) as { scanners: unknown };
  expect(saved.scanners).toEqual({
    dependencies: { mode: 'block', minSeverity: 'medium' },
    staticAnalysis: { mode: 'off', minSeverity: 'high' },
    infrastructure: { mode: 'off', minSeverity: 'high', buildImages: false },
  });

  dialog = await open();
  await expect(dialog.getByRole('combobox', { name: 'Dependency scan', exact: true })).toContainText('Block');
  // Building runs what an agent wrote: it is a choice of its own, and says what it does.
  const build = dialog.getByRole('switch', { name: 'Build images and scan the result' });
  await expect(build).toHaveCount(0);
  await choose('Infrastructure scan', 'Warn');
  await expect(build).not.toBeChecked();
  await expect(
    dialog.getByText(/Dockerfile an agent wrote, with a network, before you approve/),
  ).toBeVisible();
  await choose('Infrastructure scan', 'Off');
  await choose('Dependency scan', 'Off'); // other tests run where Docker is not available
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
});

test('project settings: a database for the tests, with what they need to reach it', async ({ page }) => {
  const open = async () => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Project settings' }).click();
    return page.getByRole('dialog', { name: 'Project settings' });
  };
  const services = async () => {
    const project = await page.request.get(`/projects/${await projectId(page)}`);
    return ((await project.json()) as { sandbox: { services?: object[] } }).sandbox.services;
  };
  let dialog = await open();
  const isolated = dialog.getByRole('switch', { name: /isolated container/ });
  await isolated.click();
  await expect(dialog.getByRole('button', { name: 'Add PostgreSQL' })).toHaveCount(0); // needs the container
  await isolated.click();
  await dialog.getByRole('button', { name: 'Add PostgreSQL' }).click();
  await dialog.getByLabel('Host name').fill('ledger-db');
  await dialog
    .getByLabel('What the tests get')
    .fill('DATABASE_URL=postgresql://test:test@ledger-db:5432/test?a=b');
  if (process.env.SHOT) {
    await dialog.getByRole('group', { name: /Service/ }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOT}/services.png` });
  }
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await services()).toMatchObject([
    {
      name: 'ledger-db',
      image: 'postgres:16-alpine',
      user: '70:70',
      ready: ['pg_isready', '-h', '127.0.0.1'],
      gateEnv: { DATABASE_URL: 'postgresql://test:test@ledger-db:5432/test?a=b' },
    },
  ]);

  // Without the container there is no way to them: refused, and nothing is lost.
  dialog = await open();
  await expect(dialog.getByLabel('Host name')).toHaveValue('ledger-db');
  await isolated.click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/services need the gates to run in a container/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Remove ledger-db' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await services()).toEqual([]);
});

test('a criterion no gate can show is checked by the approver', async ({ page }) => {
  const pid = await projectId(page);
  const autoRun = (on: boolean) =>
    page.request.patch(`/projects/${pid}`, { data: { scheduling: { autoRun: on } } });
  await autoRun(false); // an earlier test turned it on
  await page.request.post('/tasks', {
    data: {
      projectId: pid,
      ...spec('Feels fast', 'feels-fast', { acceptanceCriteria: ['done', 'It feels fast on a phone'] }),
    },
  });
  await card(page, 'Backlog', 'Feels fast').click();
  const sheet = page.getByRole('dialog', { name: 'Feels fast' });
  await sheet.getByRole('button', { name: 'Check by hand: It feels fast on a phone' }).click();
  await expect(sheet.getByText('Checked by a person', { exact: true })).toHaveCount(1);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/criterion.png` });
  await sheet.getByRole('button', { name: 'Run' }).click();

  const item = approval(page, 'Feels fast');
  await expect(item.getByText('Check yourself: no gate and no review did')).toBeVisible();
  await expect(item).toContainText('It feels fast on a phone');
  await expect(sheet.getByRole('button', { name: /Leave to the gates/ })).toHaveCount(0);
  await page.keyboard.press('Escape'); // the task covers the approvals
  await expect(sheet).toHaveCount(0);
  await item.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('alertdialog')).toContainText(
    'You confirm that you checked: It feels fast on a phone',
  );
  await page.getByRole('button', { name: 'Cancel' }).click();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/open-criterion.png` });
  await autoRun(true);
});

test('prompts: read the text agents are given, and see the versions a task used', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Prompts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Prompts' });
  await expect(dialog.getByLabel('Prompt text')).toContainText('You are IMPLEMENTING the task');
  await dialog.getByRole('combobox', { name: 'Prompt' }).click();
  await page.getByRole('option', { name: 'specify.product-manager', exact: true }).click();
  await expect(dialog.getByLabel('Prompt text')).toContainText('{{idea}}');
  await expect(dialog.getByRole('combobox', { name: 'Version' })).toContainText('v1 · active');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await card(page, 'Done', 'Ledger core').click();
  const sheet = page.getByRole('dialog', { name: 'Ledger core' });
  await sheet.getByRole('tab', { name: 'Executions' }).click();
  await expect(sheet.getByText('mode.review v1, review.rubric v1')).toBeVisible();
});

test('models and effort: set a review effort, see it saved and inherited values explained', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Models and effort' }).click();
  const dialog = page.getByRole('dialog', { name: 'Models and effort' });
  await expect(dialog.getByText('Not saved yet')).toBeVisible();

  // Codex reviews think harder; Claude Code's implementation uses a named model. Per-mode values sit
  // behind each provider's disclosure.
  const codex = dialog.getByRole('region', { name: 'Codex' });
  const claude = dialog.getByRole('region', { name: 'Claude Code' });
  await codex.getByRole('button', { name: /Per-mode overrides/ }).click();
  await codex.getByRole('combobox', { name: 'Codex review effort' }).click();
  await page.getByRole('option', { name: 'Effort: xhigh', exact: true }).click();
  await claude.getByRole('button', { name: /Per-mode overrides/ }).click();
  await dialog.getByLabel('Claude Code implement model').fill('claude-opus-5-5');
  // An unsafe model name is refused before anything is sent.
  await dialog.getByLabel('Codex all modes model').fill('gpt --dangerously');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByLabel('Codex all modes model').fill('');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  const saved = (await (await page.request.get('/settings/models')).json()) as {
    saved: unknown;
    version: number;
  };
  expect(saved.saved).toEqual({
    'claude-code': { modes: { implement: { model: 'claude-opus-5-5' } } },
    codex: { modes: { review: { effort: 'xhigh' } } },
  });

  // Reopened, the dialog shows what is saved and who saved it: providers with overrides open by
  // themselves, and a mode without a value says what it inherits.
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Models and effort' }).click();
  await expect(codex.getByRole('button', { name: 'Per-mode overrides (1 set)' })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(dialog.getByRole('combobox', { name: 'Codex review effort' })).toContainText('xhigh');
  await expect(dialog.getByRole('combobox', { name: 'Codex implement effort' })).toContainText(
    'Inherit: provider default',
  );
  await expect(dialog.getByText(/Last saved by .* ago/)).toBeVisible();
  // Leave nothing behind for other tests.
  await page.request.put('/settings/models', { data: { settings: {}, version: saved.version } });
});

test('models and effort: another operator saving never wipes unsaved edits', async ({ page }) => {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Models and effort' }).click();
  const dialog = page.getByRole('dialog', { name: 'Models and effort' });
  const model = dialog.getByLabel('Codex all modes model');
  await model.fill('gpt-mine');

  // Meanwhile someone else saves.
  const before = (await (await page.request.get('/settings/models')).json()) as { version: number };
  const theirs = await page.request.put('/settings/models', {
    headers: { 'x-factory-actor': 'bob' },
    data: { settings: { codex: { model: 'gpt-theirs' } }, version: before.version },
  });
  expect(theirs.ok()).toBe(true);

  // Saving is refused (409); the refresh that follows keeps this operator's edit and explains why.
  await dialog.getByRole('button', { name: 'Save' }).click();
  const notice = dialog.getByRole('status');
  await expect(notice).toContainText('bob saved these settings while you were editing');
  await expect(model).toHaveValue('gpt-mine');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();

  // Reloading shows their version and allows saving again.
  await notice.getByRole('button', { name: 'Reload their version' }).click();
  await expect(model).toHaveValue('gpt-theirs');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled();
  const after = (await (await page.request.get('/settings/models')).json()) as { version: number };
  await page.request.put('/settings/models', { data: { settings: {}, version: after.version } });
});

test('knowledge: add an entry, see it in a task context, archive it', async ({ page }) => {
  await page.getByRole('tab', { name: 'Knowledge' }).click();
  await page.getByRole('button', { name: 'Add knowledge' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add knowledge' });
  await dialog.getByLabel('Title').fill('Ledger amounts are integers');
  await dialog.getByLabel('Content').fill('Store money as integer cents; never floats.');
  await dialog.getByLabel('Applies to').fill('ledger/**');
  await dialog.getByRole('button', { name: 'Add' }).click();
  const entry = page.getByRole('article', { name: 'Ledger amounts are integers' });
  await expect(entry).toContainText('ledger/**');

  const pid = await projectId(page);
  const t = await (
    await page.request.post('/tasks', { data: { projectId: pid, ...spec('Ledger totals', 'ledger') } })
  ).json();
  await page.goto(`/ui/#task/${t.id}`);
  const ctx = page.getByRole('list', { name: 'Context for agents' });
  await expect(ctx).toContainText('Ledger amounts are integers');
  await expect(ctx).toContainText('applies to ledger/**');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Knowledge' }).click();
  await entry.getByRole('button', { name: 'Archive' }).click();
  await expect(entry).toHaveCount(0);
  await page.goto(`/ui/#task/${t.id}`);
  await expect(
    page.getByText('No project knowledge, related work or code applies to this task.'),
  ).toBeVisible();
});

test('specification: idea to approved plan, traced tasks and active decisions', async ({ page }) => {
  await page.getByRole('tab', { name: 'Specifications' }).click();
  await page.getByRole('button', { name: 'New specification' }).click();
  const dialog = page.getByRole('dialog', { name: 'New specification' });
  await dialog.getByLabel('Title').fill('Expense tracker');
  await dialog.getByLabel('Idea').fill('Households want to track shared expenses');
  await dialog.getByRole('button', { name: 'Start' }).click();

  // Agents run as a job; the page follows the live events until the plan waits for approval.
  const panel = page.getByRole('article', { name: /SPEC-\d+ Expense tracker/ });
  await expect(panel.getByText('Awaiting approval')).toBeVisible();
  const pipeline = panel.getByRole('list', { name: 'Pipeline' });
  // Default roles (ADR 0016): Claude Code authors, Codex critiques on the other provider.
  await expect(pipeline).toContainText('Product manager(claude-code)');
  await expect(pipeline).toContainText('Analyst review(codex)');
  await expect(panel.getByRole('cell', { name: 'FR-1' })).toBeVisible();

  // Cancelling the confirmation creates nothing.
  await panel.getByRole('button', { name: 'Approve' }).click();
  const confirm = page.getByRole('alertdialog', { name: /Approve SPEC-\d+\?/ });
  await expect(confirm).toContainText('This creates 1 task');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByText('Awaiting approval')).toBeVisible();

  await panel.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('combobox', { name: 'Planning of its tasks' }).click();
  await page.getByRole('option', { name: 'Single' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve and create tasks' }).click();
  await expect(panel.getByText('Approved', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: /Plan/ }).click();
  const created = panel.getByRole('button', { name: /TASK-\d+ MOCK task/ });
  await expect(created).toBeVisible();
  await created.click();
  // Started already when the project runs ready work by itself: then it is text, not a choice.
  await expect(page.getByRole('dialog', { name: 'MOCK task' }).getByText(/^single$/i)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Knowledge' }).click();
  await expect(page.getByRole('article', { name: /SPEC-\d+ ADR-1: MOCK decision/ })).toBeVisible();
});

test('specification: edit it before approval, and approve exactly what was edited', async ({ page }) => {
  const pid = await projectId(page);
  const created = (await (
    await page.request.post('/specifications', {
      data: { projectId: pid, title: 'Editable plan', idea: 'Something small' },
    })
  ).json()) as { id: string };
  await page.getByRole('tab', { name: 'Specifications' }).click();
  await page
    .getByRole('navigation', { name: 'Specifications' })
    .getByRole('button', { name: /Editable plan/ })
    .click();
  const panel = page.getByRole('article', { name: /SPEC-\d+ Editable plan/ });
  await expect(panel.getByText('Awaiting approval')).toBeVisible();

  await panel.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = panel.getByRole('form', { name: /Edit SPEC-/ });
  await editor.getByLabel('FR-1 acceptance criteria').fill('it works\nit is fast');

  // Someone else saves first: what is typed stays, and saving over their version is impossible.
  type Detail = {
    product: { openQuestions: string[] };
    design: object;
    specification: { revision: number };
  };
  const detail = (await (await page.request.get(`/specifications/${created.id}`)).json()) as Detail;
  const other = await page.request.put(`/specifications/${created.id}/edit`, {
    headers: { 'x-factory-actor': 'colleague' },
    data: {
      revision: 0,
      product: { ...detail.product, openQuestions: ['Should it be fast?'] },
      design: detail.design,
    },
  });
  expect(other.ok()).toBe(true);
  await expect(editor.getByText(/colleague saved a newer version/)).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await expect(editor.getByLabel('FR-1 acceptance criteria')).toHaveValue('it works\nit is fast');
  await editor.getByRole('button', { name: 'Cancel editing' }).click();

  // A plan that does not hold together is kept, and cannot be approved.
  await panel.getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.getByLabel('mock-1 file scope').fill('**');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(panel.getByText(/covers the whole repository/)).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve' })).toBeDisabled();

  await panel.getByRole('button', { name: 'Edit', exact: true }).click();
  await editor.getByLabel('mock-1 file scope').fill('src/small.js');
  await editor.getByLabel('FR-1 acceptance criteria').fill('it works\nit is fast');
  await editor.getByLabel('Should it be fast?').fill('Yes, under a second');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await panel.getByRole('tab', { name: /Changes/ }).click();
  const changes = panel.getByRole('list', { name: 'Changes' });
  await expect(changes).toContainText('requirement FR-1: acceptance criteria');
  await expect(changes).toContainText('it is fast');
  await expect(changes).toContainText('Yes, under a second');

  await panel.getByRole('tab', { name: /Requirements/ }).click();
  const decisions = panel.getByRole('list', { name: 'Decisions' });
  await expect(decisions).toContainText('Yes, under a second');
  await expect(decisions).toContainText('Not checked yet');
  await panel.getByRole('button', { name: 'Check with the analyst' }).click();
  await expect(panel.getByText(/Checked by the analyst \(codex\)/)).toBeVisible();
  await expect(decisions).toContainText('In FR-1');

  await panel.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve and create tasks' }).click();
  await expect(panel.getByText('Approved', { exact: true })).toBeVisible();
  const tasks = (await (await page.request.get(`/tasks?projectId=${pid}`)).json()) as Array<{
    specificationId: string;
    allowedPaths: string[];
    description: string;
  }>;
  const task = tasks.find((t) => t.specificationId === created.id)!;
  expect(task.allowedPaths).toEqual(['src/small.js']);
  expect(task.description).toContain('it is fast');
  expect(task.description).toContain('Answer: Yes, under a second');
});

test('quality policy: confirm the tests a project needs, add a rule, and stop high-risk work that lacks them', async ({
  page,
}) => {
  const open = async () => {
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Quality policy' }).click();
    return page.getByRole('dialog', { name: 'Quality policy' });
  };
  let dialog = await open();
  await dialog.getByRole('tab', { name: 'Tests' }).click();
  await expect(dialog.getByRole('list', { name: 'Test matrix' })).toContainText('unit');
  await dialog.getByRole('button', { name: 'Confirm this list' }).click();
  await expect(dialog.getByText('Confirmed by a person.')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Architecture' }).click();
  await dialog.getByLabel('Files').fill('src/ui/**');
  await dialog.getByLabel('Targets').fill('src/db/**');
  await dialog.getByLabel('Reason').fill('UI goes through the API');
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  await expect(dialog.getByRole('list', { name: 'Rules' })).toContainText(
    'src/ui/** must not import src/db/**',
  );
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  dialog = await open();
  await dialog.getByRole('tab', { name: 'Architecture' }).click();
  await expect(dialog.getByRole('list', { name: 'Rules' })).toContainText('ui-goes-through-the-api');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Critical work needs a plan a person approved; everything missing is named.
  const pid = await projectId(page);
  const t = (await (
    await page.request.post('/tasks', {
      data: { projectId: pid, ...spec('Delete old records', 'cleanup'), risk: 'critical' },
    })
  ).json()) as { id: string };
  await page.request.post(`/tasks/${t.id}/run`, { data: {} });
  await page.goto(`/ui/#task/${t.id}`);
  const sheet = page.getByRole('dialog', { name: 'Delete old records' });
  await expect(sheet.getByText('Blocked', { exact: true })).toBeVisible();
  await expect(sheet.getByText(/critical risk needs an integration test command/).first()).toBeVisible();
  const plan = sheet.getByRole('region', { name: 'Operational plan' });
  await plan.getByLabel('Steps').fill('Delete in batches');
  await plan.getByLabel('How it is verified').fill('Counts match');
  await plan.getByLabel('How it is undone').fill('Restore the backup');
  await plan.getByRole('button', { name: 'Save plan' }).click();
  await plan.getByRole('button', { name: 'Approve plan' }).click();
  await expect(plan).toContainText('Approved by');
});

test('quality policy: removing a command leaves the arguments of the others as they were', async ({
  page,
}) => {
  const pid = await projectId(page);
  const gates = [
    { gate: 'C', name: 'lint', argv: ['npm', 'run', 'lint'] },
    { gate: 'D', name: 'one', argv: ['node', '-e', 'console.log("gate passed")'] },
    { gate: 'D', name: 'two', argv: ['node', '--test'] },
  ];
  await page.request.patch(`/projects/${pid}`, { data: { gates } });
  await page.reload();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Quality policy' }).click();
  const dialog = page.getByRole('dialog', { name: 'Quality policy' });
  await dialog.getByRole('button', { name: 'Remove command 1' }).click();
  await dialog.getByLabel('Command 2', { exact: true }).fill('node --test test');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const saved = (await (await page.request.get(`/projects/${pid}`)).json()) as { gates: typeof gates };
  expect(saved.gates.map((g) => g.argv)).toEqual([gates[1]!.argv, ['node', '--test', 'test']]);
  await page.request.patch(`/projects/${pid}`, { data: { gates: [] } }); // as the other tests expect it
});

test('specification design: diagrams render, contracts and stories are shown, and the trace names gaps', async ({
  page,
}) => {
  const pid = await projectId(page);
  const created = (await (
    await page.request.post('/specifications', {
      data: { projectId: pid, title: 'Notes service', idea: 'Keep notes', designReview: 'always' },
    })
  ).json()) as { id: string };
  await page.getByRole('tab', { name: 'Specifications' }).click();
  await page
    .getByRole('navigation', { name: 'Specifications' })
    .getByRole('button', { name: /Notes service/ })
    .click();
  const panel = page.getByRole('article', { name: /SPEC-\d+ Notes service/ });
  await expect(panel.getByText('Awaiting approval')).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Pipeline' })).toContainText('Design review(codex)');

  // The mock architect writes a placeholder: put a real design in its place.
  const design = richDesign();
  for (const t of design.tasks) t.allowedPaths = [`traced-${t.ref}/**`];
  const { specification } = (await (await page.request.get(`/specifications/${created.id}`)).json()) as {
    specification: { revision: number };
  };
  const edit = await page.request.put(`/specifications/${created.id}/edit`, {
    data: { revision: specification.revision, product: richProduct, design },
  });
  expect(edit.ok(), await edit.text()).toBe(true);

  await panel.getByRole('tab', { name: /Design/ }).click();
  await expect(panel.getByRole('img', { name: 'Component diagram' })).toContainText('Reader');
  await expect(panel.getByRole('img', { name: 'Data model diagram' })).toContainText('Note');
  await expect(panel.getByRole('cell', { name: 'GET /notes/{id}' })).toBeVisible();
  await expect(panel.getByText('Mitigation: Check the owner')).toBeVisible();
  await expect(panel.getByText('Deployed with the existing service')).toBeVisible();
  await panel.getByRole('tab', { name: /Plan/ }).click();
  await expect(panel.getByRole('region', { name: 'Backlog' })).toContainText('As a reader, I want to read');

  await panel.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Approve and create tasks' }).click();
  await expect(panel.getByText('Approved', { exact: true })).toBeVisible();
  await panel.getByRole('tab', { name: 'Traceability' }).click();
  const trace = panel.getByRole('table', { name: 'Traceability' });
  await expect(trace).toContainText('Notes can be read');
  await expect(trace).toContainText('not merged');
  await expect(trace).toContainText('no test was added or changed for it');
});

test('releases: prepare, approve, and refuse to deploy where nothing is configured yet', async ({ page }) => {
  await page.getByRole('tab', { name: 'Releases' }).click();
  await expect(page.getByRole('main')).not.toContainText('view ==='); // no code leaks into the page
  await expect(page.getByRole('button', { name: 'Add knowledge' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Delivery settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delivery settings' });
  await dialog.getByRole('button', { name: 'Add environment' }).click();
  await dialog.getByLabel('Name').fill('production');
  await dialog.getByLabel('Health address').fill('http://127.0.0.1:9/health');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/production is not supported/)).toBeVisible();
  await dialog.getByLabel('Name').fill('staging');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'Prepare' }).click();
  const panel = page.getByRole('article', { name: /Release 0\.1\.0/ });
  await expect(panel.getByText('Awaiting approval')).toBeVisible();
  const readiness = panel.getByRole('definition').filter({ hasText: 'no test command is configured' });
  await expect(readiness).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Release', exact: true })).toBeDisabled();
  await expect(panel.getByText('There is no earlier release to go back to')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Reject' }).click();
  await expect(panel.getByText('Rejected', { exact: true })).toBeVisible();
});

test('knowledge: earlier versions stay readable, a skill is used, and deleting removes the text', async ({
  page,
}) => {
  await page.getByRole('tab', { name: 'Knowledge' }).click();
  await page.getByRole('button', { name: 'Add knowledge' }).click();
  const add = page.getByRole('dialog', { name: 'Add knowledge' });
  await add.getByLabel('Title').fill('Rounding of totals');
  await add.getByLabel('Content').fill('Round half up.');
  await add.getByRole('button', { name: 'Add' }).click();
  const entry = page.getByRole('article', { name: 'Rounding of totals' });

  await entry.getByRole('button', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: 'Rounding of totals' });
  await details.getByLabel('Content').fill('Round half to even.');
  await details.getByLabel('Why it changes').fill('Bank rules');
  await details.getByLabel('Valid until').fill('2020-01-01');
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(entry).toContainText('Round half to even.');
  await expect(entry).toContainText('Expired');
  const review = page.getByText('To look at again').locator('xpath=ancestor::*[@data-slot="card"]');
  await expect(review).toContainText('it has expired, so agents no longer get it');

  await entry.getByRole('button', { name: 'Details' }).click();
  await expect(details.getByLabel('Valid until')).toHaveValue('2020-01-01');
  await details.getByText(/Version 1,/).click();
  await expect(details.getByRole('region', { name: 'Earlier versions' })).toContainText('Round half up.');
  await details.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(entry).toHaveCount(0);

  await page.getByRole('button', { name: 'Use Unit tests' }).click();
  await expect(page.getByRole('article', { name: 'Unit tests' })).toContainText('Skill version 1');
  await expect(page.getByRole('button', { name: 'Use Unit tests' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Instruction files' })).toContainText(
    'AGENTS.md does not exist yet',
  );
  // Leave nothing behind for the other tests.
  await page.getByRole('article', { name: 'Unit tests' }).getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByRole('article', { name: 'Unit tests' })).toHaveCount(0);
});

test('add an existing repository, start a bug fix and a specification from a document, archive it', async ({
  page,
}) => {
  const repo = join(mkdtempSync(join(tmpdir(), 'e2e-shop-')), 'shop');
  mkdirSync(join(repo, 'test'), { recursive: true });
  writeFileSync(
    join(repo, 'package.json'),
    JSON.stringify({ name: 'shop', type: 'module', scripts: { test: 'node --test' } }),
  );
  writeFileSync(join(repo, 'test/a.test.js'), "import { test } from 'node:test';\ntest('a', () => {});\n");
  const git = gitIn(repo);
  await git('init', '-q', '-b', 'main');
  await git('add', '.');
  await git('commit', '-qm', 'init');

  const menu = (item: string) =>
    page
      .getByRole('button', { name: 'More actions' })
      .click()
      .then(() => page.getByRole('menuitem', { name: item }).click());
  await menu('Add a project');
  const dialog = page.getByRole('dialog', { name: 'Add a project' });
  await dialog.getByLabel('Path').fill(repo);
  await dialog.getByRole('button', { name: 'Inspect' }).click();
  const found = dialog.getByRole('region', { name: 'What was found' });
  await expect(found).toContainText('D npm run test');
  await expect(found).toContainText('Add a pipeline');
  await dialog.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('shop');

  await menu('Maintain');
  const maintain = page.getByRole('dialog', { name: 'Maintain' });
  await maintain.getByLabel('Title').fill('Totals are wrong');
  await maintain.getByLabel('Description').fill('1 + 2 gives 12');
  await maintain.getByLabel('Files it may change').fill('src/**\ntest/**');
  await maintain
    .getByLabel('Logs or reports')
    .setInputFiles({ name: 'api.log', mimeType: 'text/plain', buffer: Buffer.from('ERROR total=12') });
  await expect(maintain.getByText('api.log')).toBeVisible();
  await maintain.getByRole('button', { name: 'Create task' }).click();
  const sheet = page.getByRole('dialog', { name: 'Totals are wrong' });
  await expect(sheet.getByRole('list', { name: 'Context for agents' })).toContainText('api.log');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Specifications' }).click();
  await page.getByRole('button', { name: 'New specification' }).first().click();
  const create = page.getByRole('dialog', { name: 'New specification' });
  await create.getByLabel('Title').fill('Discounts');
  await create
    .getByLabel('Documents')
    .setInputFiles({ name: 'brief.md', mimeType: 'text/markdown', buffer: Buffer.from('# Discounts') });
  await create.getByLabel('Constraints').fill('No new dependency');
  await create.getByRole('button', { name: /Start|Create/ }).click();
  await expect(page.getByRole('article', { name: /SPEC-001 Discounts/ })).toContainText('Awaiting approval');

  await menu('Archive project');
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('E2E line');
  await menu('Add a project');
  await dialog.getByRole('tab', { name: 'Archived' }).click();
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('combobox', { name: 'Project' })).toContainText('shop');
});

test('a change that happens while a page loads, or before the live connection is made, is not missed', async ({
  page,
}) => {
  const pid = await projectId(page);
  // Other tests leave another project selected.
  await page.getByRole('combobox', { name: 'Project' }).click();
  await page.getByRole('option', { name: 'E2E line' }).click();
  const create = async (title: string) => {
    const r = await page.request.post('/specifications', {
      data: { projectId: pid, title, idea: 'Something small, written slowly' },
    });
    return ((await r.json()) as { id: string }).id;
  };
  const written = async (id: string) =>
    expect
      .poll(async () => JSON.stringify(await (await page.request.get(`/specifications/${id}`)).json()))
      .toContain('"state":"REVIEW_PENDING"');
  const open = async (title: string) => {
    await page.getByRole('tab', { name: 'Specifications' }).click();
    await page
      .getByRole('navigation', { name: 'Specifications' })
      .getByRole('button', { name: new RegExp(title) })
      .click();
  };
  const shown = (title: string) =>
    expect(
      page.getByRole('article', { name: new RegExp(`SPEC-\\d+ ${title}`) }).getByText('Awaiting approval'),
    ).toBeVisible({ timeout: 8_000 });

  /**
   * Opens a specification whose first answer is from before the change and arrives after it. The worker may
   * be faster than the click; then there is nothing to miss, and another one is tried.
   */
  const openOutdated = async (title: string, before = async () => {}) => {
    for (let i = 1; i <= 8; i++) {
      const name = `${title} ${Date.now()}`;
      await before();
      const id = await create(name);
      let outdated: boolean | undefined;
      await page.route(`**/specifications/${id}`, async (route) => {
        const response = await route.fetch();
        if (outdated === undefined) {
          outdated = (await response.text()).includes('"state":"DRAFTING"');
          await written(id);
          await new Promise((ok) => setTimeout(ok, 500));
        }
        await route.fulfill({ response });
      });
      await open(name);
      await expect(page.getByRole('article', { name: new RegExp(`SPEC-\\d+ ${name}`) })).toBeVisible();
      if (outdated) return name;
    }
    throw new Error('the worker was always faster');
  };

  await shown(await openOutdated('Slow answer'));

  // Now without a live connection until the page has its outdated answer.
  let connect = () => {};
  const connected = new Promise<void>((ok) => (connect = ok));
  await page.route('**/events?*', async (route) => {
    await connected;
    await route.continue();
  });
  const late = await openOutdated('Late connection', async () => {
    await page.getByRole('tab', { name: 'Board' }).click();
    await page.reload();
    await expect(page.getByRole('tab', { name: 'Specifications' })).toBeVisible();
  });
  connect();
  await shown(late);
});

test('metrics: the numbers are the API’s, filters and drill-down work, on a phone too', async ({ page }) => {
  const pid = await projectId(page);
  // One finished task of its own, so there is something to measure.
  const task = (await (
    await page.request.post('/tasks', { data: { projectId: pid, ...spec('Measured work', 'measured') } })
  ).json()) as { id: string };
  await page.request.post(`/tasks/${task.id}/run`, { data: { wait: true } });
  const approvals = (await (await page.request.get('/approvals?status=pending')).json()) as Array<{
    id: string;
    taskId: string;
  }>;
  const approvalId = approvals.find((a) => a.taskId === task.id)!.id;
  await page.request.post(`/approvals/${approvalId}/approve`, { data: { merge: false } });
  await page.request.post(`/tasks/${task.id}/merge`, { data: { wait: true } });

  await page.getByRole('tab', { name: 'Metrics' }).click();
  const choose = async (label: string, option: string) => {
    await page.getByRole('combobox', { name: label, exact: true }).click();
    await page.getByRole('option', { name: option, exact: true }).click();
  };
  // Another test may have added a project, which the page would then start with.
  await choose('Metrics project', 'E2E line');
  await choose('Time range', 'All time');
  await choose('Task kind', 'feature');
  const report = (await (await page.request.get(`/metrics/outcomes?project=${pid}&kind=feature`)).json()) as {
    metrics: Array<{ id: string; title: string; tasks: number; value: number }>;
  };
  const firstPass = report.metrics.find((m) => m.id === 'first_pass_rate')!;
  const card = page.getByRole('region', { name: firstPass.title });
  await expect(card.getByRole('button')).toHaveText(`${Math.round(firstPass.value * 100)}%`);
  await expect(card.getByText(`${firstPass.tasks} tasks, n = ${firstPass.tasks}`)).toBeVisible();
  if (firstPass.tasks < 10) await expect(card.getByText('Small sample')).toBeVisible();

  await card.getByRole('button').click();
  const dialog = page.getByRole('dialog', { name: firstPass.title });
  await expect(dialog.getByRole('listitem')).toHaveCount(firstPass.tasks);
  await expect(dialog.getByText('Measured work')).toBeVisible();
  await page.keyboard.press('Escape');

  const accessible = async () => {
    // A closing menu or dialog still hides the page behind it; check once it has gone.
    await expect(page.locator('[aria-hidden="true"] main')).toHaveCount(0);
    await expect(page.locator('header[aria-hidden="true"]')).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  };
  await accessible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Dark theme|Light theme/ }).click();
  await accessible();
  await page.setViewportSize({ width: 375, height: 700 });
  await expect(card).toBeVisible();
  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(375);
  // Put the theme and the view back for the tests that follow.
  await page.setViewportSize({ width: 1500, height: 900 });
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: /Dark theme|Light theme/ }).click();
  await page.getByRole('tab', { name: 'Board' }).click();
});

test('a benchmark run is confirmed with its estimate, then can be cancelled', async ({ page }) => {
  await page.getByRole('tab', { name: 'Benchmarks' }).click();
  await page.getByRole('combobox', { name: 'Dataset' }).click();
  await page.getByRole('option').first().click();
  const show = page.getByRole('button', { name: 'Show estimate' });
  await page.getByLabel('Money limit (USD)').fill('1');
  // The reviewer is the other provider, so it needs a limit too.
  await page.getByLabel('Codex token limit').fill('1000');
  await page.getByLabel('Claude Code token limit').fill('1000');
  await page.getByLabel('Execution limit').fill('100');
  await expect(show).toBeDisabled();
  await page.getByLabel('Minute limit').fill('10');
  await expect(page.getByRole('button', { name: 'Start run' })).toHaveCount(0);
  await show.click();
  const estimate = page.getByRole('region', { name: 'Estimate' });
  await expect(estimate).toContainText('attempts');
  await expect(estimate).toContainText('limit 100');
  // A change takes the confirmation away until the new estimate is seen.
  await page.getByLabel('Execution limit').fill('200');
  await expect(page.getByRole('button', { name: 'Start run' })).toHaveCount(0);
  await show.click();
  await page.getByRole('button', { name: 'Start run' }).click();
  const runs = page.getByRole('list', { name: 'Benchmark runs' });
  await expect(runs.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Cancel run' }).click();
  await expect(runs.getByText('cancelled', { exact: true })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
});

test('improvements: a proposal shows its exact change, and a rejected one is recognised', async ({
  page,
}) => {
  const proposal = {
    target: 'rule.context',
    content: '{"budgetChars":16000}',
    title: 'Give agents more project knowledge',
    hypothesis: 'fewer findings about missing context',
    metric: 'repair_cycles',
    expected: { direction: 'decrease', by: 0.2 },
    risks: 'longer prompts',
    rollback: 'activate the previous version',
  };
  const protectedChange = await page.request.post('/improvements', {
    data: { ...proposal, content: '{"budgetChars":16000,"maxBudgetUsd":99}' },
  });
  expect(protectedChange.ok()).toBe(false);
  const created = await page.request.post('/improvements', { data: proposal });
  expect(created.ok()).toBe(true);
  const { id } = (await created.json()) as { id: string };
  // Nothing can be approved or promoted without an experiment, through the API as in the page.
  for (const step of ['approve', 'promote'])
    expect((await page.request.post(`/improvements/${id}/${step}`, { data: {} })).ok()).toBe(false);

  await page.getByRole('tab', { name: 'Improvements' }).click();
  await page.getByRole('button', { name: /Give agents more project knowledge/ }).click();
  await expect(page.getByText('+{"budgetChars":16000}')).toBeVisible();
  await expect(page.getByText('-{"budgetChars":12000}')).toBeVisible();
  await expect(page.getByText('Not tried yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve this exact change' })).toHaveCount(0);
  await page.getByLabel('Reason to reject').fill('no evidence yet');
  await page.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('rejected', { exact: true })).toBeVisible();

  const again = await page.request.post('/improvements', { data: proposal });
  expect(await again.text()).toContain('no evidence yet');
});
