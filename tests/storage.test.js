import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { openStore } from '../server/storage.js';

test('Upstash writes one expiring snapshot, reads it and clears the last room', async t => {
  let stored, ttl;
  const http = createServer(async (req, res) => {
    assert.equal(req.method, 'POST');
    assert.equal(req.headers.authorization, 'Bearer local-test-token');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const [op, key, value, expiration, seconds] = JSON.parse(Buffer.concat(chunks));
    assert.equal(key, 'styling-tennis:rooms:v1');
    let result = null;
    if (op === 'SET') {
      assert.equal(expiration, 'EX');
      stored = value;
      ttl = seconds;
      result = 'OK';
    } else if (op === 'GET') {
      result = stored ?? null;
    } else if (op === 'DEL') {
      stored = undefined;
      result = 1;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ result }));
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise(done => http.close(done)));
  const store = await openStore({
    UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${http.address().port}`,
    UPSTASH_REDIS_REST_TOKEN: 'local-test-token',
  });
  assert.equal(await store.read(), null);
  const snapshot = { version: 1, savedAt: Date.now(), rooms: [{ code: '700123' }] };
  await store.write(snapshot);
  assert.deepEqual(await store.read(), snapshot);
  assert.ok(ttl >= 300 && ttl < 600);
  await store.write({ ...snapshot, rooms: [] });
  assert.equal(await store.read(), null);
});

test('no provider starts in memory and incomplete provider settings are explicit', async () => {
  assert.equal(await openStore({}), null);
  await assert.rejects(() => openStore({ UPSTASH_REDIS_REST_URL: 'http://localhost' }), /Incomplete/);
});
