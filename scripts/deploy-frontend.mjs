import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const releaseId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const previousRelease = /(?:src|href)="\/releases\/([0-9a-f-]+)\//;
const keepForMs = 7 * 86400000;

// 逐级检查目录，不跟随符号链接或 Windows junction。
export function checkedDirectory(parent, target, create = false) {
  const relative = path.relative(parent, target);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('发布目录必须位于指定目录内');
  let current = parent;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (create && !fs.existsSync(current)) fs.mkdirSync(current);
    const info = fs.lstatSync(current);
    if (!info.isDirectory() || info.isSymbolicLink() || fs.realpathSync(current) !== current) throw new Error('发布目录不能使用链接');
  }
  return current;
}

function readIfExists(file) {
  const entry = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return '';
  if (!entry.isFile()) throw new Error('发布元数据必须为普通文件');
  return fs.readFileSync(file, 'utf8');
}

export function publishFrontend(workspace, stagePath, outputPath, id, now = Date.now()) {
  const source = checkedDirectory(workspace, stagePath);
  if (!releaseId.test(id)) throw new Error('发布版本标识无效');
  const html = readIfExists(path.join(source, 'index.html'));
  if (html.match(previousRelease)?.[1] !== id) throw new Error('暂存构建缺少带版本的入口');
  const output = checkedDirectory(workspace, outputPath, true);
  const releases = checkedDirectory(output, path.join(output, 'releases'), true);
  const lockFile = path.join(releases, '.publish-lock');
  const lock = fs.openSync(lockFile, 'wx', 0o600);
  try {
    const index = path.join(output, 'index.html');
    const previous = readIfExists(index).match(previousRelease)?.[1];
    const destination = path.join(releases, id);
    if (fs.lstatSync(destination, { throwIfNoEntry: false })) throw new Error('发布版本已存在');
    const marker = path.join(output, '.managed-releases');
    if (!fs.lstatSync(marker, { throwIfNoEntry: false })) fs.writeFileSync(marker, '', { flag: 'wx' });
    // 新资源先就位，再原子替换入口；旧入口指向的资源仍留在原处。
    fs.renameSync(source, destination);
    const entry = path.join(output, `.index-${id}.tmp`);
    fs.writeFileSync(entry, html, { flag: 'wx', flush: true });
    fs.renameSync(entry, index);
    try {
      if (previous && previous !== id && releaseId.test(previous) && fs.existsSync(path.join(releases, previous))) {
        const retiredDir = checkedDirectory(releases, path.join(releases, previous));
        fs.writeFileSync(path.join(retiredDir, '.retired'), String(now), { flag: 'wx' });
      }
      for (const name of fs.readdirSync(releases)) {
        if (name === id || !releaseId.test(name)) continue;
        const directory = checkedDirectory(releases, path.join(releases, name));
        const retired = Number(readIfExists(path.join(directory, '.retired')));
        if (retired > 0 && now - retired >= keepForMs) fs.rmSync(directory, { recursive: true });
      }
    } catch { console.warn('前端已发布，但部分旧版本未能标记或清理'); }
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockFile);
  }
}

function run(relative, args) {
  const result = spawnSync(process.execPath, [path.join(root, relative), ...args], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('前端构建失败；现有入口未替换');
}

function main(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--output' || !args[1])) throw new Error('用法：npm run deploy:frontend [-- --output <工作区内的目录>]');
  const output = path.resolve(root, args[1] || 'dist');
  const stageRoot = checkedDirectory(root, path.join(root, '.frontend-staging'), true);
  const stage = fs.mkdtempSync(path.join(stageRoot, 'build-'));
  const id = randomUUID();
  try {
    run('node_modules/vue-tsc/bin/vue-tsc.js', ['--noEmit']);
    run('node_modules/vite/bin/vite.js', ['build', '--outDir', stage, '--base', `/releases/${id}/`]);
    publishFrontend(root, stage, output, id);
    console.log(`前端已发布：${path.relative(root, output) || '.'} (${id})`);
  } finally {
    if (fs.existsSync(stage)) fs.rmSync(checkedDirectory(stageRoot, stage), { recursive: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
