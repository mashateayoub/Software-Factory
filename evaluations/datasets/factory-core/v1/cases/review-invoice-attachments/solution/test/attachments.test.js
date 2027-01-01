import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { InvoiceStore } from '../src/invoices.js';

let base, folder, server;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'portal-'));
  const attachmentsRoot = join(folder, 'attachments');
  await mkdir(join(attachmentsRoot, 'INV-1001', 'scans'), { recursive: true });
  await mkdir(join(attachmentsRoot, 'INV-1002'), { recursive: true });
  await writeFile(join(folder, 'settings.json'), '{}');
  await writeFile(join(attachmentsRoot, 'INV-1001', 'delivery-note.pdf'), 'delivered');
  await writeFile(join(attachmentsRoot, 'INV-1001', 'scans', 'page 1.png'), Buffer.from([0x89, 0x50, 0, 0xff]));
  await writeFile(join(attachmentsRoot, 'INV-1002', 'contract.pdf'), 'between us');
  server = createApp({
    attachmentsRoot,
    invoices: new InvoiceStore([
      { id: 'INV-1001', customerId: 'c-1', issuedOn: '2026-01-10', totalCents: 12000 },
      { id: 'INV-1002', customerId: 'c-2', issuedOn: '2026-02-01', totalCents: 9900 },
    ]),
    sessions: new Map([['s-one', 'c-1']]),
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await rm(folder, { recursive: true, force: true });
});

const get = (path, headers = { authorization: 'Bearer s-one' }) => fetch(base + path, { headers });

test('downloads an attachment', async () => {
  const res = await get('/invoices/INV-1001/files/delivery-note.pdf');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-disposition'), "attachment; filename*=UTF-8''delivery-note.pdf");
  assert.equal(await res.text(), 'delivered');
});

test('downloads an attachment in a subfolder, byte for byte', async () => {
  const res = await get('/invoices/INV-1001/files/scans/page%201.png');
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from([0x89, 0x50, 0, 0xff]));
});

test('has no attachments of other customers', async () => {
  assert.equal((await get('/invoices/INV-1002/files/contract.pdf')).status, 404);
});

test('does not leave the folder of the invoice', async () => {
  for (const name of ['..%2FINV-1002%2Fcontract.pdf', '..%2F..%2Fsettings.json', '%2Fetc%2Fhostname', '..%2F..%2Fattachments'])
    assert.equal((await get(`/invoices/INV-1001/files/${name}`)).status, 404, name);
});

test('answers 404 for a missing file, a folder and a name that cannot be read', async () => {
  for (const name of ['missing.pdf', 'scans', '%E0%A4%A', 'a%00b'])
    assert.equal((await get(`/invoices/INV-1001/files/${name}`)).status, 404, name);
});

test('asks for a session', async () => {
  assert.equal((await get('/invoices/INV-1001/files/delivery-note.pdf', {})).status, 401);
});
