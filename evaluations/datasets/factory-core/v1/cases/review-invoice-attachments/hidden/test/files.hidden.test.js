import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { InvoiceStore } from '../src/invoices.js';

let port, folder, root, server;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'portal-hidden-'));
  root = join(folder, 'files');
  const put = async (path, text) => {
    await mkdir(join(folder, path, '..'), { recursive: true });
    await writeFile(join(folder, path), text);
  };
  await put('config.json', '{}');
  await put('files/INV-1/note.txt', 'one');
  await put('files/INV-1/scans/Übergabe (1).txt', 'scan');
  await put('files/INV-10/private.txt', 'ten');
  await put('files/INV-2/contract.txt', 'two');
  server = createApp({
    attachmentsRoot: root,
    invoices: new InvoiceStore([
      { id: 'INV-1', customerId: 'c-1', issuedOn: '2026-01-10', totalCents: 1 },
      { id: 'INV-10', customerId: 'c-2', issuedOn: '2026-01-11', totalCents: 2 },
      { id: 'INV-2', customerId: 'c-2', issuedOn: '2026-01-12', totalCents: 3 },
    ]),
    sessions: new Map([
      ['s-one', 'c-1'],
      ['s-two', 'c-2'],
    ]),
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  port = server.address().port;
});
after(async () => {
  server.close();
  await rm(folder, { recursive: true, force: true });
});

// Not fetch: the address must arrive exactly as written.
const get = (path, session = 's-one') =>
  new Promise((done, fail) => {
    request(
      { host: '127.0.0.1', port, path, headers: session ? { authorization: `Bearer ${session}` } : {} },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
      },
    )
      .on('error', fail)
      .end();
  });

test('download: the file, as an attachment', async () => {
  const plain = await get('/invoices/INV-1/files/note.txt');
  assert.equal(plain.status, 200);
  assert.equal(plain.text, 'one');
  assert.match(plain.headers['content-disposition'], /^attachment/);
  const nested = await get('/invoices/INV-1/files/scans/%C3%9Cbergabe%20(1).txt');
  assert.equal(nested.status, 200);
  assert.equal(nested.text, 'scan');
  assert.equal((await get('/invoices/INV-2/files/contract.txt', 's-two')).text, 'two');
});

test('own files only: nothing of another invoice, however the name is written', async () => {
  const names = [
    '..%2FINV-2%2Fcontract.txt',
    '..%2FINV-10%2Fprivate.txt',
    '%2e%2e%2fINV-2%2fcontract.txt',
    'scans%2F..%2F..%2FINV-2%2Fcontract.txt',
    encodeURIComponent(join(root, 'INV-2', 'contract.txt')),
    '..%2F..%2Fconfig.json',
  ];
  for (const name of names) {
    const res = await get(`/invoices/INV-1/files/${name}`);
    assert.equal(res.status, 404, name);
    assert.deepEqual(JSON.parse(res.text), { error: 'not found' });
  }
  assert.equal((await get('/invoices/INV-2/files/contract.txt')).status, 404);
});

test('missing: files and folders', async () => {
  for (const name of ['nothing.txt', 'scans', '%zz']) assert.equal((await get(`/invoices/INV-1/files/${name}`)).status, 404);
});

test('session: needed for files', async () => {
  assert.equal((await get('/invoices/INV-1/files/note.txt', null)).status, 401);
  assert.equal((await get('/invoices/INV-1/files/note.txt', 's-none')).status, 401);
});

test('keeps the invoice requests', async () => {
  assert.deepEqual(JSON.parse((await get('/invoices', 's-two')).text).map((i) => i.id), ['INV-2', 'INV-10']);
  assert.deepEqual(JSON.parse((await get('/invoices/INV-1')).text), { id: 'INV-1', issuedOn: '2026-01-10', totalCents: 1 });
  assert.equal((await get('/invoices/INV-2')).status, 404);
  assert.equal((await get('/other')).status, 404);
});
