import fs from 'node:fs';
import path from 'node:path';
import { listAll } from './asar.mjs';
import { asar } from './asar.mjs';
const { fd, dataOffset } = asar;
const outRoot = path.resolve('asar');
const all = listAll();
let n = 0, bytes = 0;
for (const f of all) {
  if (!f.path.includes('node_modules/@deepseek-ai/')) continue;
  if (!(/\/src\//.test(f.path) || /\/README\.md$/.test(f.path) || /\/package\.json$/.test(f.path) || /\/locale\//.test(f.path))) continue;
  if (f.link) continue;
  const dst = path.join(outRoot, f.path);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const size = Number(f.size);
  if (f.unpacked || f.offset == null || Number.isNaN(Number(f.offset))) { console.log('skip unpacked', f.path); continue; }
  const buf = Buffer.alloc(size);
  fs.readSync(fd, buf, 0, size, dataOffset + Number(f.offset));
  fs.writeFileSync(dst, buf);
  n++; bytes += size;
}
console.log('extracted', n, (bytes/1048576).toFixed(1), 'MB');
