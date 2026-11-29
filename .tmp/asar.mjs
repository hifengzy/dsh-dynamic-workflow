import fs from 'node:fs';
import path from 'node:path';
const asarPath = '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar';
const fd = fs.openSync(asarPath, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerSize = head.readUInt32LE(4);
const jsonLen = head.readUInt32LE(12);
const jsonBuf = Buffer.alloc(jsonLen);
fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
const header = JSON.parse(jsonBuf.toString('utf8'));
const dataOffset = 8 + headerSize;
export const asar = { fd, header, dataOffset, asarPath };
globalThis.asar = asar;
export function listAll(node = header, prefix = '', out = []) {
  for (const [name, entry] of Object.entries(node.files || {})) {
    const p = prefix ? prefix + '/' + name : name;
    if (entry.files) listAll(entry, p, out);
    else out.push({ path: p, size: entry.size, offset: String(entry.offset), link: entry.link, unpacked: entry.unpacked });
  }
  return out;
}
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const all = listAll();
  const q = process.argv[2] || '';
  for (const f of all) if (f.path.includes(q)) console.log(f.size, f.path);
}
