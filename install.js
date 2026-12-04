#!/usr/bin/env node
'use strict';

// 一键安装：把 skill 复制到 agent 的 skills 目录，装好 Node 依赖，
// 再检查/引导安装夸克官方 skill（quarkclouddrive）。

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const readline = require('readline');

const SKILL_NAME = 'netdisk-library';
const SOURCE_DIR = __dirname;

function log(msg) { process.stdout.write(msg + '\n'); }
function fail(msg) { process.stderr.write('安装失败: ' + msg + '\n'); process.exit(1); }

function parseArgs(argv) {
  const opts = { dir: '', force: false, yes: false, noQuark: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dir') opts.dir = argv[++i] || '';
    else if (a === '--force') opts.force = true;
    else if (a === '--yes' || a === '-y') opts.yes = true;
    else if (a === '--no-quark') opts.noQuark = true;
    else if (a === '-h' || a === '--help') opts.help = true;
  }
  return opts;
}

function usage() {
  log([
    '用法: npx --yes github:Sh-Fang/netdisk-library [选项]',
    '',
    '选项:',
    '  --dir <目录>   安装到指定目录（默认放到已存在的 agent skills 目录）',
    '  --yes, -y      不询问，自动安装夸克官方 skill',
    '  --no-quark     跳过夸克官方 skill 的检查与安装',
    '  --force        目标已存在时强制覆盖文件',
    '  -h, --help     显示帮助'
  ].join('\n'));
}

function pythonCmd() {
  for (const cmd of [process.env.PYTHON, 'python', 'python3']) {
    if (!cmd) continue;
    const r = spawnSync(cmd, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return cmd;
  }
  return null;
}

function npmCmd() {
  return 'npm';
}

function pickSkillsDir() {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.claude', 'skills'),
    path.join(home, '.dsh', 'skills'),
    path.join(home, '.codex', 'skills'),
    path.join(home, '.agents', 'skills'),
    path.join(home, '.cursor', 'skills')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function isSymlink(p) {
  try { return fs.lstatSync(p).isSymbolicLink(); } catch (e) { return false; }
}

function copySkill(target, force) {
  if (fs.existsSync(target) || isSymlink(target)) {
    if (isSymlink(target)) {
      log('目标已存在且是符号链接，保持原样：' + target);
      log('开发模式下请直接修改源目录，不执行覆盖。');
      return false;
    }
    if (!force) log('目标已存在，更新文件（保留 node_modules）：' + target);
  }
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(SOURCE_DIR, target, {
    recursive: true,
    force: true,
    filter: (src) => {
      const rel = path.relative(SOURCE_DIR, src);
      if (!rel) return true;
      const parts = rel.split(path.sep);
      return !['node_modules', '.git', 'browse', '__pycache__'].some(p => parts.includes(p));
    }
  });
  return true;
}

function installDeps(target) {
  log('安装 Node 依赖...');
  const r = spawnSync(npmCmd(), ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: target,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  if (r.error) fail('npm install 无法启动: ' + r.error.message);
  if (r.status !== 0) fail('npm install 失败，请检查网络后重试');
}

function findQuark(target, python) {
  const r = spawnSync(python, [path.join('scripts', 'find_quark_cli.py'), '--json'], {
    cwd: target,
    encoding: 'utf8'
  });
  if (r.status !== 0) return null;
  try {
    const j = JSON.parse(r.stdout);
    return j.ok ? j : null;
  } catch (e) {
    return null;
  }
}

function confirm(question) {
  if (!process.stdin.isTTY) return Promise.resolve(false);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      const s = (answer || '').trim().toLowerCase();
      resolve(s === '' || s === 'y' || s === 'yes');
    });
  });
}

async function maybeInstallQuark(target, opts, python) {
  if (opts.noQuark) {
    log('已跳过夸克官方 skill 的检查。');
    return;
  }
  const found = findQuark(target, python);
  if (found) {
    log('已找到夸克官方 skill：' + found.skill_dir + '（v' + (found.version || '?') + '）');
    return;
  }

  log('未找到夸克官方 skill（quarkclouddrive），转存功能需要它。');
  const yes = opts.yes || await confirm('现在从夸克官方地址安装？[Y/n] ');
  if (!yes) {
    log('已跳过。需要时运行：');
    log('  ' + python + ' "' + path.join(target, 'scripts', 'install_quark_skill.py') + '"');
    return;
  }

  log('正在从夸克官方地址安装...');
  const r = spawnSync(python, [path.join('scripts', 'install_quark_skill.py'), '--json'], {
    cwd: target,
    stdio: 'inherit'
  });
  if (r.status !== 0) {
    log('夸克官方 skill 安装失败，可稍后重试上面的命令。');
    return;
  }

  const again = findQuark(target, python);
  if (!again) {
    log('安装完成但未能定位 CLI，请检查上方输出。');
    return;
  }
  log('夸克官方 skill 已就绪：' + again.skill_dir);
  log('下一步登录：node "' + again.cli + '" login');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { usage(); return; }

  const python = pythonCmd();
  if (!python) fail('未找到 python，请先安装 Python 3.9+');

  const target = opts.dir
    ? path.resolve(opts.dir)
    : path.join(pickSkillsDir(), SKILL_NAME);

  log('安装到：' + target);
  copySkill(target, opts.force);
  installDeps(target);
  await maybeInstallQuark(target, opts, python);

  log('');
  log('安装完成。在对话里直接说「找资源」「找磁力」即可触发 skill。');
  log('也可以单独搜索：node "' + path.join(target, 'scripts', 'torrent_search.js') + '" --kw "关键词"');
}

main().catch(err => fail(err && err.stack ? err.stack : String(err)));
