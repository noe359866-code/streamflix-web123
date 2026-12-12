// Synthetic CPU benchmark: no network, no real provider latency.
// Run with: node scripts/benchmark-stream-selection.mjs
import { selectStreams } from '../addon/stream-results.js';
import { defaults } from '../addon/config.js';
import { performance } from 'node:perf_hooks';
const candidates = Array.from({length: 2500}, (_,i) => ({name:`Example Movie 2020 ${i%2?'1080p':'2160p'} ${i%3?'English':'Latino'} BluRay`,hash:i.toString(16).padStart(40,'0'),seeders:(i*37)%1000,source:'Test',verified:true}));
const opts={meta:{name:'Example Movie',year:2020},type:'movie',config:{...defaults,sort:'quality',limit:50},collect:[]};
for(let i=0;i<2;i++){opts.collect=[];selectStreams(candidates,opts)}
const t=performance.now();for(let i=0;i<5;i++){opts.collect=[];selectStreams(candidates,opts)}console.log(((performance.now()-t)/5).toFixed(1)+' ms/run, 2500 candidates');
