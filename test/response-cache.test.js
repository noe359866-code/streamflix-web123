import assert from 'node:assert/strict';
import test from 'node:test';
import { createResponseCache } from '../addon/http.js';

test('coalesces a 5,000-request burst for the same cache key', async () => {
  const cache = createResponseCache({ maxEntries: 8 });
  let executions = 0;
  const produce = async () => {
    executions += 1;
    await new Promise(resolve => setTimeout(resolve, 5));
    return { body: '{"streams":[]}', ttlMs: 10_000 };
  };

  const results = await Promise.all(
    Array.from({ length: 5_000 }, () => cache.get('stream:movie:tt1234567', produce))
  );

  assert.equal(executions, 1);
  assert.equal(results.length, 5_000);
  assert.ok(results.every(result => result.body === '{"streams":[]}'));
  assert.equal(cache.size, 1);
});

test('expires entries and evicts the least recently used entry at capacity', async () => {
  const cache = createResponseCache({ maxEntries: 2 });
  let calls = 0;
  const make = (body, ttlMs = 10_000) => async () => {
    calls += 1;
    return { body, ttlMs };
  };

  await cache.get('a', make('a'));
  await cache.get('b', make('b'));
  await cache.get('a', make('unused')); // Touch a, so b is least recently used.
  await cache.get('c', make('c'));
  assert.equal(cache.size, 2);
  await cache.get('b', make('b-reloaded'));
  assert.equal(calls, 4);

  const expiring = createResponseCache({ maxEntries: 1 });
  await expiring.get('short', make('first', 1));
  await new Promise(resolve => setTimeout(resolve, 5));
  await expiring.get('short', make('second', 10_000));
  assert.equal(calls, 6);
});

test('does not retain a response larger than the configured memory budget', async () => {
  const cache = createResponseCache({ maxEntries: 4, maxBytes: 8 });
  let calls = 0;
  const produce = async () => ({ body: `${++calls}:too-large`, ttlMs: 10_000 });

  await cache.get('large', produce);
  await cache.get('large', produce);

  assert.equal(calls, 2);
  assert.equal(cache.size, 0);
  assert.equal(cache.bytes, 0);
});

test('la desconexión del primer cliente no cancela el trabajo compartido', async () => {
  const { runSharedStreamTask } = await import('../addon/http.js');
  const { runWithRequestSignal, getRequestSignal, waitForAbort } = await import('../addon/errors.js');
  const cache = createResponseCache({ maxEntries: 8 });
  const owner = new AbortController();
  let finish, calls = 0, sharedSignal;
  const task = () => runSharedStreamTask(async () => {
    calls++;
    sharedSignal = getRequestSignal();
    await new Promise(resolve => { finish = resolve; });
    sharedSignal.throwIfAborted();
    return { body: '{"streams":[{"infoHash":"ok"}]}', ttlMs: 1000 };
  });
  const first = runWithRequestSignal(owner.signal, () => waitForAbort(cache.get('same', task), owner.signal));
  const rejected = assert.rejects(first, { name: 'AbortError' });
  await new Promise(resolve => setImmediate(resolve));
  const second = cache.get('same', task);
  owner.abort();
  await rejected;
  assert.equal(sharedSignal.aborted, false);
  finish();
  assert.match((await second).body, /infoHash/);
  assert.equal(calls, 1);
});
