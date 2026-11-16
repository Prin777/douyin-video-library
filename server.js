const http = require('node:http');
const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const profileUrl = require('./profile-url');

const library = path.resolve(process.env.VIDEO_DIR || path.join(__dirname, 'videos'));
const types = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.m4v': 'video/mp4' };

async function catalog(folder = library, parts = []) {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const videos = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.metadata-')) continue;
    const location = path.join(folder, entry.name);
    const segments = [...parts, entry.name];
    if (entry.isDirectory()) {
      videos.push(...await catalog(location, segments));
    } else if (entry.isFile() && Object.hasOwn(types, path.extname(entry.name).toLowerCase())) {
      videos.push({
        url: '/media/' + segments.map(encodeURIComponent).join('/'),
        author: parts[0] || '未分类',
        title: path.parse(entry.name).name,
        time: (await fs.stat(location)).mtimeMs,
      });
    }
  }
  return videos;
}

let download = null;

function json(res, status, data) {
  return res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(data));
}

function localRequest(req) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || '') &&
    (!req.headers.origin || req.headers.origin === 'http://' + req.headers.host);
}

async function downloads(req, res) {
  if (!localRequest(req)) return json(res, 403, { error: '下载操作请在服务器本机打开' });
  if (req.method === 'GET') return json(res, 200, { download });
  if (req.method !== 'POST') return json(res, 405, { error: '请求方式无效' });
  if (download?.state === 'running') return json(res, 409, { error: '已有下载任务在运行' });
  if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: '请求格式无效' });
  let link;
  try {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) return json(res, 413, { error: '链接过长' });
    }
    link = profileUrl(JSON.parse(body).url);
  } catch {
    return json(res, 400, { error: '请输入有效的抖音个人主页链接' });
  }
  if (download?.state === 'running') return json(res, 409, { error: '已有下载任务在运行' });

  const job = download = { state: 'running', url: link, total: null, processed: 0, summary: null,
    message: '正在读取作者的作品列表…' };
  const child = spawn(process.execPath, [path.join(__dirname, 'sync.js'), '--url', link], {
    cwd: __dirname, env: { ...process.env, VIDEO_DIR: library }, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  createInterface({ input: child.stdout }).on('line', line => {
    const total = /^已找到 (\d+) 条作品/.exec(line);
    const processed = /^已(?:处理|跳过) (\d+) 条/.exec(line);
    const summary = /^下载 (\d+)，跳过 (\d+)，失败 (\d+)/.exec(line);
    if (total) {
      job.total = Number(total[1]);
      job.message = '正在检查本地视频…';
    }
    if (processed) {
      job.processed = Number(processed[1]);
      job.message = '正在同步视频…';
    }
    if (summary) {
      job.summary = { downloaded: Number(summary[1]), skipped: Number(summary[2]), failed: Number(summary[3]) };
    }
  });
  let loginRequired = false;
  createInterface({ input: child.stderr }).on('line', line => {
    if (/登录|403/.test(line)) loginRequired = true;
  });
  child.on('error', () => { job.message = '无法启动下载程序'; });
  child.on('close', code => {
    job.state = code === 0 ? 'complete' : 'failed';
    if (code === 0) job.message = '同步完成';
    else if (loginRequired) job.message = '请在服务器本机运行 node sync.js --login 登录抖音，再重试';
    else if (!job.summary) job.message = '同步失败，请检查下载环境和抖音连接后重试';
    else job.message = '部分作品同步失败，可以重试';
  });
  return json(res, 202, { download: job });
}

async function media(req, res, url) {
  const parts = url.slice('/media/'.length).split('/').map(decodeURIComponent);
  if (parts.some(part => !part || part === '.' || part === '..' || /[/\\:\x00]/.test(part))) {
    return res.writeHead(400).end();
  }
  const type = types[path.extname(parts.at(-1)).toLowerCase()];
  if (!type) return res.writeHead(404).end();
  const file = await fs.realpath(path.join(library, ...parts));
  const relative = path.relative(await fs.realpath(library), file);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    return res.writeHead(404).end();
  }
  const { size } = await fs.stat(file);
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = size - 1;
  if (req.headers.range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (match && match[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match && match[2]) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (start > end) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(req.headers.range ? 206 : 200, headers);
  if (req.method === 'HEAD' || !size) return res.end();
  await pipeline(createReadStream(file, { start, end }), res);
}

async function main() {
  await fs.mkdir(library, { recursive: true });
  const page = await fs.readFile(path.join(__dirname, 'index.html'));
  const downloadPage = await fs.readFile(path.join(__dirname, 'download.html'));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8080);
  http.createServer(async (req, res) => {
    try {
      const url = req.url.split('?')[0];
      if (url === '/api/download') return await downloads(req, res);
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
      if (url === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
      if (url === '/download') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(downloadPage);
      if (url === '/api/videos') {
        const videos = await catalog();
        videos.sort((a, b) => b.time - a.time || a.url.localeCompare(b.url));
        return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(videos));
      }
      if (url.startsWith('/media/')) return await media(req, res, url);
      res.writeHead(404).end();
    } catch (error) {
      if (res.destroyed || res.headersSent) return res.destroy();
      const status = error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : error instanceof URIError ? 400 : 500;
      res.writeHead(status).end();
    }
  }).listen(port, host, () => console.log(`http://${host}:${port}`));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
