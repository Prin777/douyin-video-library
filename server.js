const http = require('node:http');
const fs = require('node:fs/promises');
const { createReadStream, existsSync } = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const openAuth = require('./auth');
const profileUrl = require('./profile-url');
const { sharedProfileUrl } = profileUrl;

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
let importingLogin = false;
const runtime = path.join(__dirname, '.douyin-runtime');
const localPython = path.join(runtime, 'venv', 'Scripts', 'python.exe');
const douyinPython = process.env.DOUYIN_PYTHON || (existsSync(localPython) ? localPython : 'python');
const douyinData = path.resolve(process.env.DOUYIN_DATA_DIR || path.join(runtime, 'data'));

function json(res, status, data) {
  return res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
    .end(JSON.stringify(data));
}

async function readJson(req, limit = 65536) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) return null;
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

async function downloadAuthors(req, res, auth) {
  if (['GET', 'HEAD'].includes(req.method)) {
    const counts = new Map();
    for (const video of await catalog()) counts.set(video.author, (counts.get(video.author) || 0) + 1);
    const saved = new Map(auth.downloadAuthors().map(author => [author.name, author.url]));
    const names = [...new Set([...counts.keys(), ...saved.keys()])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    return json(res, 200, { authors: names.map(name => ({
      name, url: saved.get(name) || null, videos: counts.get(name) || 0,
    })) });
  }
  if (req.method !== 'POST') return json(res, 405, { error: '请求方式无效' });
  const body = await readJson(req, 8192);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!name || name.length > 255 || /[\x00-\x1f]/.test(name)) {
    return json(res, 400, { error: '请填写有效的作者名称' });
  }
  let url;
  try {
    if (body.action === 'save') url = profileUrl(body.url);
    else if (body.action !== 'remove') return json(res, 400, { error: '无效的操作' });
  } catch {
    return json(res, 400, { error: '请输入有效的抖音个人主页链接' });
  }
  await auth.updateDownloadAuthor(name, url);
  return json(res, 200, {});
}

function checkDouyinLogin(action, config = '') {
  return new Promise(resolve => {
    const child = spawn(douyinPython, [path.join(__dirname, 'douyin-login.py'), douyinData, action], {
      stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, timeout: 10000,
    });
    child.on('error', () => resolve(3));
    child.on('close', code => resolve(code));
    child.stdin.on('error', () => {});
    child.stdin.end(config, 'utf8');
  });
}

async function douyinLogin(req, res) {
  if (['GET', 'HEAD'].includes(req.method)) {
    const result = await checkDouyinLogin('status');
    if (result === 0 || result === 2) return json(res, 200, { configured: result === 0 });
    return json(res, 500, { error: '无法读取抖音登录配置，请检查容器环境和挂载目录权限' });
  }
  if (req.method !== 'POST') return json(res, 405, { error: '请求方式无效' });
  if (importingLogin || download?.state === 'running') {
    return json(res, 409, { error: '请等当前下载或导入结束后再更新登录状态' });
  }
  const body = await readJson(req, 512 * 1024);
  if (typeof body?.config !== 'string' || Buffer.byteLength(body.config) > 128 * 1024) {
    return json(res, 400, { error: '请选择不超过 128 KB 的 config.yaml 文件' });
  }
  if (importingLogin || download?.state === 'running') {
    return json(res, 409, { error: '请等当前下载或导入结束后再更新登录状态' });
  }
  importingLogin = true;
  try {
    const result = await checkDouyinLogin('import', body.config);
    if (result === 0) return json(res, 200, { configured: true });
    if (result === 2) return json(res, 400, { error: '文件格式无效，或缺少抖音登录 Cookie' });
    return json(res, 500, { error: '无法保存登录状态，请检查容器环境和挂载目录权限' });
  } finally {
    importingLogin = false;
  }
}

async function downloads(req, res, auth) {
  if (req.method === 'GET') return json(res, 200, { download });
  if (req.method !== 'POST') return json(res, 405, { error: '请求方式无效' });
  if (download?.state === 'running') return json(res, 409, { error: '已有下载任务在运行' });
  if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: '请求格式无效' });
  let link;
  let fromList = false;
  let latest = false;
  try {
    const body = await readJson(req, 8192);
    if (typeof body?.name === 'string') {
      const author = auth.downloadAuthors().find(item => item.name === body.name);
      if (!author) return json(res, 404, { error: '该作者已从下载名单移除，请刷新后重试' });
      link = author.url;
      fromList = true;
      latest = body.latest === true;
    } else {
      link = sharedProfileUrl(body?.url);
    }
  } catch {
    return json(res, 400, { error: '未找到抖音主页链接，请粘贴主页分享文案或链接' });
  }
  if (download?.state === 'running') return json(res, 409, { error: '已有下载任务在运行' });

  if (importingLogin) return json(res, 409, { error: '正在导入抖音登录状态，请稍后再试' });

  const job = download = { state: 'running', url: link, total: null, processed: 0, summary: null,
    message: '正在读取作者的作品列表…' };
  const child = spawn(process.execPath, [path.join(__dirname, 'sync.js'), '--url', link, ...(latest ? ['--latest'] : [])], {
    cwd: __dirname, env: { ...process.env, VIDEO_DIR: library, DOUYIN_DATA_DIR: douyinData }, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let saveHomepage;
  createInterface({ input: child.stdout }).on('line', line => {
    if (!fromList && !saveHomepage && line.startsWith('作者目录 ')) {
      try {
        const name = JSON.parse(line.slice('作者目录 '.length));
        if (typeof name === 'string' && name.length && name.length <= 255) {
          saveHomepage = auth.updateDownloadAuthor(name, link, true).catch(() => {
            job.homepageSaveFailed = true;
          });
        }
      } catch {
        // Ignore invalid output from the downloader.
      }
    }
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
  let missingMediaTools = false;
  createInterface({ input: child.stderr }).on('line', line => {
    if (line.startsWith('RuntimeError: 请安装 FFmpeg 和 FFprobe')) missingMediaTools = true;
    if (/登录|403/.test(line)) loginRequired = true;
  });
  child.on('error', () => { job.message = '无法启动下载程序'; });
  child.on('close', async code => {
    if (saveHomepage) await saveHomepage;
    job.state = code === 0 ? 'complete' : 'failed';
    if (code === 0) job.message = latest && job.summary?.downloaded === 0 ? '没有发现本地缺少的新视频' : '同步完成';
    else if (missingMediaTools) job.message = '未找到 FFmpeg 或 FFprobe，安装或配置后再试';
    else if (loginRequired) job.message = '抖音登录可能缺失或已失效。请在电脑重新登录，导入新的 config.yaml 后再重试';
    else if (!job.summary) job.message = '同步失败，请检查下载环境和抖音连接后重试';
    else job.message = '部分作品同步失败，可以重试';
  });
  return json(res, 202, { download: job });
}

async function media(req, res, url, identity) {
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
  const resolvedParts = relative.split(path.sep);
  if (relative !== parts.join(path.sep) || resolvedParts.some(part => part.startsWith('.metadata-'))) {
    return res.writeHead(404).end();
  }
  if (!identity.allows(resolvedParts.length > 1 ? resolvedParts[0] : '未分类')) return res.writeHead(403).end();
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
  const auth = await openAuth();
  const page = await fs.readFile(path.join(__dirname, 'index.html'));
  const assets = new Map(await Promise.all([
    ['/app.js', 'text/javascript; charset=utf-8'],
    ['/app.css', 'text/css; charset=utf-8'],
  ].map(async ([url, type]) => [url, {
    type,
    content: await fs.readFile(path.join(__dirname, 'dist', url.slice(1))),
  }])));
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 8080);
  http.createServer(async (req, res) => {
    try {
      const url = req.url.split('?')[0];
      const read = ['GET', 'HEAD'].includes(req.method);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Frame-Options', 'DENY');
      const html = content => res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(content);
      if (!read && (req.headers.origin !== auth.expectedOrigin(req) || req.headers['content-type'] !== 'application/json')) {
        return json(res, 403, { error: '请求来源或格式无效' });
      }
      const asset = read && assets.get(url);
      if (asset) return res.writeHead(200, { 'Content-Type': asset.type }).end(req.method === 'HEAD' ? undefined : asset.content);
      if (url === '/login' && read) return html(page);
      const identity = auth.identify(req, res);
      if (url === '/api/login' && req.method === 'POST') {
        const body = await readJson(req, 4096);
        if (!body) return json(res, 400, { error: '请求无效' });
        const status = await auth.login(req, res, body);
        return json(res, status, { error: { 401: '账号或密码错误', 429: '尝试次数过多，请稍后重试' }[status] });
      }
      if (!identity) {
        if (read && ['/', '/download', '/roles'].includes(url)) {
          return res.writeHead(302, { Location: '/login?next=' + encodeURIComponent(url) }).end();
        }
        return json(res, 401, { error: '请先登录' });
      }
      if (url === '/api/logout' && req.method === 'POST') {
        await auth.logout(res, identity);
        return json(res, 200, {});
      }
      if (['/download', '/api/download', '/api/download-authors', '/api/download-link', '/api/douyin-login', '/roles', '/api/roles'].includes(url) && !identity.user.admin) {
        return json(res, 403, { error: '仅管理员可访问' });
      }
      if (url === '/api/download-link') {
        if (req.method !== 'POST') return json(res, 405, { error: '请求方式无效' });
        const body = await readJson(req, 8192);
        try {
          return json(res, 200, { url: sharedProfileUrl(body?.text) });
        } catch (error) {
          return json(res, 400, { error: error.message });
        }
      }
      if (url === '/api/download') return await downloads(req, res, auth);
      if (url === '/api/douyin-login') return await douyinLogin(req, res);
      if (url === '/api/download-authors') return await downloadAuthors(req, res, auth);
      if (url === '/api/roles' && req.method === 'POST') {
        const body = await readJson(req);
        if (!body || !await auth.configure(body)) return json(res, 400, { error: '请检查名称、角色和密码' });
        return json(res, 200, {});
      }
      if (!read) return res.writeHead(405).end();
      if (['/', '/download', '/roles'].includes(url)) return html(page);
      if (url === '/api/account') return json(res, 200, { admin: !!identity.user.admin });
      if (url === '/api/roles') {
        const authors = [...new Set((await catalog()).map(video => video.author))].sort();
        return json(res, 200, { ...auth.config(), authors });
      }
      if (url === '/api/videos') {
        const videos = (await catalog()).filter(video => identity.allows(video.author));
        videos.sort((a, b) => b.time - a.time || a.url.localeCompare(b.url));
        return json(res, 200, videos);
      }
      if (url.startsWith('/media/')) return await media(req, res, url, identity);
      res.writeHead(404).end();
    } catch (error) {
      if (res.destroyed || res.headersSent) return res.destroy();
      const status = error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : error instanceof URIError ? 400 : 500;
      res.writeHead(status).end();
    }
  }).listen(port, host, () => console.log(`http://${host}:${port}`));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
