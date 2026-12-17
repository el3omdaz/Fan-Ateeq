// يشغّل كل ملفات الاختبار (test/*.test.js) بمشغّل الاختبارات المدمج في Node — يعمل على Node 18 وما بعده
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2);
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.test.js') && (!only.length || only.some((o) => f.includes(o))))
  .sort()
  .map((f) => path.join(dir, f));
if (!files.length) {
  console.error('لا توجد ملفات اختبار مطابقة');
  process.exit(1);
}
const child = spawn(process.execPath, ['--test', ...files], { stdio: 'inherit' });
child.on('close', (code) => process.exit(code ?? 1));
