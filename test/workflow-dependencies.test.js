import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

const workflows = new URL('../.github/workflows/', import.meta.url);

test('cada job que ejecuta scripts Node instala sus propias dependencias', async () => {
  for (const file of await readdir(workflows)) {
    if (!file.endsWith('.yml')) continue;
    const text = await readFile(new URL(file, workflows), 'utf8');
    // Cada job tiene su propio runner; una instalación en otro job no sirve.
    const jobs = text.split(/^  [\w-]+:\s*$/m).slice(1);
    for (const job of jobs) {
      const runAt = job.search(/\brun:.*(?:node scripts\/|npm test)/);
      if (runAt < 0) continue;
      const setupAt = job.indexOf('uses: actions/setup-node@');
      const installAt = job.indexOf('run: npm ci ');
      assert.ok(setupAt >= 0 && setupAt < installAt, `${file}: preparar Node antes de npm ci`);
      assert.ok(installAt >= 0 && installAt < runAt, `${file}: instalar dependencias antes de ejecutar scripts`);
    }
  }
});
