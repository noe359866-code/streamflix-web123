import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';

import { createRequestGate } from '../addon/common.js';
import { getRequestSignal, runWithRequestContext, runWithRequestSignal, withDeadline } from '../addon/errors.js';
import { languagesOf } from '../addon/languages.js';
import { createRequestScheduler } from '../addon/request.js';
import { readTorrent } from '../addon/torrent-file.js';
import { makeTorrent } from '../scripts/torrent-fixture.mjs';

const deferred = () => {
  let resolve;
  const promise = new Promise(resolvePromise => { resolve = resolvePromise; });
  return { promise, resolve };
};

test('bajo saturación las descargas low progresan sin perder la prioridad inicial de las búsquedas', async () => {
  const scheduler = createRequestScheduler({ maxConcurrent: 1, perOrigin: 10, maxQueued: 20 });
  const gates = [deferred(), deferred(), deferred()];
  const order = [];
  const high = gates.map((gate, index) => scheduler.run(`high-${index}`, () => {
    order.push(`h${index}`);
    return gate.promise;
  }, undefined, 'high'));
  const low = scheduler.run('low-origin', () => {
    order.push('low');
    return 'low';
  }, undefined, 'low');
  await nextTurn();
  assert.deepEqual(order, ['h0']);

  gates[0].resolve('h0');
  await high[0];
  await nextTurn();
  assert.deepEqual(order, ['h0', 'h1']);

  gates[1].resolve('h1');
  await high[1];
  await nextTurn();
  assert.ok(order.indexOf('low') < order.indexOf('h2'), 'la descarga low no debe esperar a toda la cola high');

  gates[2].resolve('h2');
  await Promise.all([...high, low]);
  await nextTurn();
  assert.equal(scheduler.active, 0);
  assert.equal(scheduler.queued, 0);
});

test('una consulta coalescida sobrevive al primer cliente y se cancela si nadie espera', async () => {
  const gate = createRequestGate({ ttlMs: 1000, propagateErrors: true });
  let calls = 0;
  let releaseTask;
  let sharedSignal;
  const task = () => {
    calls++;
    sharedSignal = getRequestSignal();
    return new Promise(resolve => {
      releaseTask = () => {
        sharedSignal.throwIfAborted();
        resolve(['ok']);
      };
    });
  };

  const first = withDeadline(() => gate('shared-key', task), 20);
  const firstRejected = assert.rejects(first, { code: 'UPSTREAM_TIMEOUT' });
  const second = withDeadline(() => gate('shared-key', task), 500);
  await nextTurn();
  await nextTurn();
  assert.equal(calls, 1);
  assert.equal(typeof releaseTask, 'function');
  await firstRejected;
  assert.equal(sharedSignal.aborted, false, 'el segundo suscriptor todavía necesita la tarea');
  releaseTask();
  assert.deepEqual(await second, ['ok']);
  assert.equal(calls, 1);

  const controller = new AbortController();
  let cancelledSignal;
  const cancelled = runWithRequestSignal(controller.signal, () => gate('cancelled-key', () => {
    cancelledSignal = getRequestSignal();
    return new Promise(() => {});
  }));
  await nextTurn();
  controller.abort(new DOMException('cliente cancelado', 'AbortError'));
  await assert.rejects(cancelled, { name: 'AbortError' });
  await nextTurn();
  assert.equal(cancelledSignal.aborted, true, 'sin suscriptores no debe quedar trabajo en segundo plano');
});

test('un gate con deadline pero sin signal conserva el vencimiento y no deja trabajo en curso', async () => {
  const gate = createRequestGate({ ttlMs: 1000 });
  let taskSignal;
  await assert.rejects(
    runWithRequestContext({ signal: null, deadlineAt: Date.now() + 20 }, () => gate('context-deadline', () => {
      taskSignal = getRequestSignal();
      return new Promise(() => {});
    })),
    { code: 'UPSTREAM_TIMEOUT' }
  );
  await nextTurn();
  assert.equal(taskSignal.aborted, true);
  assert.deepEqual(await gate('without-deadline', () => ['ok']), ['ok']);
});

test('la lectura de .torrent comparte resultados en vivo pero no cachea errores', async t => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const url = `https://public.example/performance-torrent-${Date.now()}.torrent`;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    await new Promise(resolve => setTimeout(resolve, 5));
    return new Response(makeTorrent({ name: 'Performance Example', length: 1024 * 1024 }));
  };

  const [first, second] = await Promise.all([
    readTorrent(globalThis.fetch, url),
    readTorrent(globalThis.fetch, url)
  ]);
  const third = await readTorrent(globalThis.fetch, url);
  assert.equal(calls, 1);
  assert.equal(first.infoHash, second.infoHash);
  assert.equal(first.infoHash, third.infoHash);

  const errorUrl = `https://public.example/performance-torrent-error-${Date.now()}.torrent`;
  let errorCalls = 0;
  globalThis.fetch = async () => {
    errorCalls++;
    if (errorCalls === 1) return new Response('unavailable', { status: 503 });
    return new Response(makeTorrent({ name: 'Recovered Example', length: 1024 * 1024 }));
  };
  await assert.rejects(readTorrent(globalThis.fetch, errorUrl), /HTTP 503/);
  const recovered = await readTorrent(globalThis.fetch, errorUrl);
  assert.equal(errorCalls, 2);
  assert.ok(recovered.infoHash);
});

test('la caché de idiomas no comparte arreglos mutables entre consumidores', () => {
  const first = languagesOf('Example 2020 1080p English', 'Example');
  first.push('mutation');
  const second = languagesOf('Example 2020 1080p English', 'Example');
  assert.deepEqual(second, ['ingles']);
  assert.notEqual(first, second);
});
