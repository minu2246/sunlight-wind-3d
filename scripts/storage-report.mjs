import { readdir, lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';

const root = process.cwd();
const sizes = new Map();
const links = [];
let files = 0;

async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const stat = await lstat(path);
    const relativePath = relative(root, path);
    if (stat.isSymbolicLink()) { links.push(relativePath); continue; }
    if (stat.isDirectory()) { await scan(path); continue; }
    files++;
    const category = relativePath.split(/[\\/]/)[0];
    sizes.set(category, (sizes.get(category) || 0) + stat.size);
  }
}

await scan(root);
const rows = [...sizes].sort((a, b) => b[1] - a[1]);
const format = value => value < 1024 ? `${value} B` : value < 1048576 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / 1048576).toFixed(1)} MiB`;
for (const [category, size] of rows) console.log(`${format(size).padStart(10)}  ${category}`);
console.log(`합계 ${format(rows.reduce((total, row) => total + row[1], 0))} · 파일 ${files}개`);
if (links.length) console.log(`심볼릭 링크 ${links.length}개 (크기 합계에 대상 미포함):\n${links.join('\n')}`);
