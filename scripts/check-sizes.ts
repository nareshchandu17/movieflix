import { syntheticSizeFor } from '../lib/downloads/config';
for (const q of ['SD 480p','HD 720p','HD 1080p','Ultra HD 4K','Auto']) {
  const mb = syntheticSizeFor('movie:1582770', q) / 1048576;
  console.log(q.padEnd(14), mb.toFixed(0) + ' MB');
}
for (const k of ['movie:1','movie:2','movie:3']) console.log(k, (syntheticSizeFor(k,'HD 1080p')/1073741824).toFixed(2)+'GB');
