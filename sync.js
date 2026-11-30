const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const profileUrl = require('./profile-url');

const library = path.resolve(process.env.VIDEO_DIR || path.join(__dirname, 'videos'));
const runtime = path.join(__dirname, '.douyin-runtime');
const localPython = path.join(runtime, 'venv', 'Scripts', 'python.exe');
const python = process.env.DOUYIN_PYTHON || (fs.existsSync(localPython) ? localPython : 'python');
const env = { ...process.env };
env.PYTHONIOENCODING = 'utf-8';
if (python === localPython && !env.DOUYIN_DATA_DIR) {
  env.DOUYIN_DATA_DIR = path.join(runtime, 'data');
}
const bundledTools = path.join(runtime, 'ffmpeg');
if (process.platform === 'win32' && !env.DOUYIN_FFMPEG && fs.existsSync(bundledTools)) {
  const directories = fs.readdirSync(bundledTools, { withFileTypes: true });
  const bin = directories.filter(entry => entry.isDirectory())
    .map(entry => path.join(bundledTools, entry.name, 'bin'))
    .find(folder => ['ffmpeg.exe', 'ffprobe.exe'].every(file => fs.existsSync(path.join(folder, file))));
  if (bin) {
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
    env[pathKey] = [bin, env[pathKey]].filter(Boolean).join(path.delimiter);
    env.DOUYIN_FFMPEG = path.join(bin, 'ffmpeg.exe');
  }
}
const filename = process.argv[2] || path.join(__dirname, 'accounts.json');
if (process.argv[2] === '--login') {
  const login = spawnSync(python, ['-m', 'douyin_tool', '--login'], { stdio: 'inherit', env });
  if (login.error) console.error(login.error.message);
  process.exit(login.status ?? 1);
}
try {
  const accounts = process.argv[2] === '--url'
    ? [{ name: '主页', url: process.argv[3] }]
    : JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(accounts) || !accounts.length) throw new Error('请至少配置一个账号');
  const names = new Set();
  for (const { name, url } of accounts) {
    if (typeof name !== 'string' || !name.trim() || /[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(name)
      || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name) || names.has(name.toLowerCase())) {
      throw new Error('作者目录名无效或重复');
    }
    names.add(name.toLowerCase());
    profileUrl(url);
  }
  for (const { name, url } of accounts) {
    console.log('同步 ' + name);
    const result = spawnSync(python,
      [path.join(__dirname, 'organize.py'), library,
        process.argv[2] === '--url' ? library : path.join(library, name), profileUrl(url),
        ...(process.argv[2] === '--url' && process.argv[4] === '--latest' ? ['--latest'] : [])],
      { stdio: 'inherit', env });
    if (result.status !== 0) {
      console.error(name + ' 同步失败', result.error?.message || result.status);
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
