// Synthetic CPU benchmark: no network, no real provider latency.
// Run with: node scripts/benchmark-stream-selection.mjs
import { performance } from 'node:perf_hooks';
import { selectStreams } from '../addon/stream-results.js';
import { defaults } from '../addon/config.js';

const candidates = Array.from({ length: 2500 }, (_, index) => ({
  name: `Example Movie 2020 ${index % 2 ? '1080p' : '2160p'} ${index % 3 ? 'English' : 'Latino'} BluRay`,
  hash: index.toString(16).padStart(40, '0'),
  seeders: (index * 37) % 1000,
  source: 'Test',
  verified: true
}));
const options = {
  meta: { name: 'Example Movie', year: 2020 },
  type: 'movie',
  config: { ...defaults, sort: 'quality', limit: 50 },
  collect: []
};

// Warm up caches and JIT before measuring the five runs.
for (let run = 0; run < 2; run++) {
  options.collect = [];
  selectStreams(candidates, options);
}

const startedAt = performance.now();
for (let run = 0; run < 5; run++) {
  options.collect = [];
  selectStreams(candidates, options);
}
const averageMs = (performance.now() - startedAt) / 5;
console.log(`${averageMs.toFixed(1)} ms/run, 2500 candidates`);
