import fs from 'node:fs';
import { asar } from './asar.mjs';
const buf = Buffer.alloc(16); fs.readSync(asar.fd, buf, 0, 16, 0);
const headerSize = buf.readUInt32LE(4); const jsonLen = buf.readUInt32LE(12);
const json = Buffer.alloc(jsonLen); fs.readSync(asar.fd, json, 0, jsonLen, 16);
const root = JSON.parse(json.toString('utf8'));
const target = process.argv[2].replace(/^\//, '');
let node = root;
for (const part of target.split('/')) { node = node.files?.[part]; if (!node) { console.error('not found:', part); process.exit(1); } }
if (node.files) { for (const k of Object.keys(node.files)) console.log(k + (node.files[k].files ? '/' : '')); process.exit(0); }
const out = Buffer.alloc(Number(node.size));
fs.readSync(asar.fd, out, 0, Number(node.size), asar.dataOffset + Number(node.offset));
process.stdout.write(out);
