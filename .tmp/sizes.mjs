import { listAll } from './asar.mjs';
const all = listAll();
let total = 0, n = 0;
for (const f of all) {
  if (!f.path.includes('node_modules/@deepseek-ai/')) continue;
  if (!(/\/src\//.test(f.path) || /\/README\.md$/.test(f.path) || /\/package\.json$/.test(f.path) || /\/locale\//.test(f.path))) continue;
  total += Number(f.size); n++;
}
console.log('files', n, 'MB', (total/1048576).toFixed(1));
