import { useEffect, useRef, useState } from 'react';
import { Collapsible, Dialog, Progress } from 'radix-ui';
import { Confirm, Field, Layout, RowMenu, request } from './ui';

const downloadRoute = '/api/download';
const authorsRoute = '/api/download-authors';
const loginRoute = '/api/douyin-login';

function DouyinLogin() {
  const [configured, setConfigured] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    request(loginRoute).then(data => setConfigured(data.configured)).catch(error => setStatus(error.message));
  }, []);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('config');
    if (!file?.size || file.size > 128 * 1024) return setStatus('请选择不超过 128 KB 的 config.yaml 文件。');
    setBusy(true);
    setStatus('正在导入…');
    try {
      await request(loginRoute, { config: await file.text() });
      form.reset();
      setConfigured(true);
      setStatus('已导入登录状态，可以开始下载。');
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  return <Collapsible.Root className="login-settings">
    <Collapsible.Trigger className="disclosure"><span>抖音登录设置</span>
      <span className="disclosure-meta"><span role="status">{configured === null ? (status ? '读取失败' : '读取中…') : configured ? '已配置' : '未配置'}</span>
        <span className="disclosure-arrow" aria-hidden="true">⌄</span></span>
    </Collapsible.Trigger>
    <p role="status">{status}</p>
    <Collapsible.Content><form className="stack" onSubmit={submit}>
      <p>在项目目录运行 <code>node sync.js --login</code>，登录后导入 <code>.douyin-runtime/data/config.yaml</code>。</p>
      <Field id="config" label="登录文件"><input id="config" name="config" type="file" accept=".yaml,.yml" required /></Field>
      <button disabled={busy}>导入登录状态</button>
    </form></Collapsible.Content>
  </Collapsible.Root>;
}

function AuthorList({ authors, status, busy, start, reload }) {
  const [editor, setEditor] = useState(null);
  const [remove, setRemove] = useState(null);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef(null);
  const addButton = useRef(null);
  const visible = authors.filter(author => author.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  function edit(button, author) {
    trigger.current = button;
    setError('');
    setEditor(author);
  }

  async function update(body) {
    setSaving(true);
    setError('');
    try {
      await request(authorsRoute, body);
      setEditor(null);
      await reload(body.action === 'save' ? '已保存主页' : '已移出下载名单');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  return <section className="author-directory stack">
    <div className="section-heading"><h2>下载作者名单</h2>
      <button ref={addButton} className="secondary" disabled={saving} onClick={event => edit(event.currentTarget, {})}>保存作者主页</button>
    </div>
    <input type="search" aria-label="搜索作者名单" placeholder="搜索作者" value={query} onChange={event => setQuery(event.target.value)} />
    <p role="status">{status}</p>
    {!editor && <p className="error" role="alert">{error}</p>}
    {authors.length > 0 && !visible.length && <p>没有匹配的作者。</p>}
    <ul className="list compact-list">{visible.map(author => <li key={author.name}>
      <div className="row-details"><strong>{author.name}</strong><small>{author.videos || 0} 条入库 · {author.url ? '已设主页' : '未设主页'}</small></div>
      <div className="actions">
        {author.url ? <>
          <button className="secondary" disabled={busy} onClick={() => start({ name: author.name, latest: author.videos > 0 }, author.url)}>
            {author.videos ? '获取最新' : '下载'}</button>
          <RowMenu name={author.name + ' 的操作'} disabled={saving} actions={[
            { label: '查看主页', href: author.url, external: true },
            { label: '编辑主页', select: button => edit(button, author) },
            { label: '移出名单', danger: true, select: button => { trigger.current = button; setRemove(author); } },
          ]} />
        </> : <button className="secondary" disabled={saving} onClick={event => edit(event.currentTarget, author)}>填写主页</button>}
      </div>
    </li>)}</ul>
    {remove && <Confirm label="移出名单" title={'移出「' + remove.name + '」？'} description="已下载的视频会保留。"
      onConfirm={() => update({ action: 'remove', name: remove.name })} onDismiss={() => setRemove(null)}
      restoreFocus={() => (trigger.current?.disabled ? addButton.current : trigger.current)?.focus()} />}
    <Dialog.Root open={!!editor} onOpenChange={open => { if (!open && !saving) setEditor(null); }}>
      <Dialog.Portal><Dialog.Overlay className="overlay" /><Dialog.Content className="modal"
        onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
        <Dialog.Title>{editor?.name ? '编辑作者主页' : '保存作者主页'}</Dialog.Title>
        <Dialog.Description>将主页加入名单，之后可从名单发起下载。</Dialog.Description>
        <form className="stack" onSubmit={event => {
          event.preventDefault();
          const fields = new FormData(event.currentTarget);
          update({ action: 'save', name: fields.get('name'), url: fields.get('url') });
        }}>
          <Field id="author-name" label="作者名称"><input id="author-name" name="name" defaultValue={editor?.name} readOnly={!!editor?.name} required maxLength={255} /></Field>
          <Field id="author-url" label="抖音主页链接"><input id="author-url" name="url" defaultValue={editor?.url} type="url" required maxLength={2048} placeholder="https://www.douyin.com/user/…" /></Field>
          <p className="error" role="alert">{error}</p>
          <div className="actions"><Dialog.Close type="button" className="secondary" disabled={saving}>取消</Dialog.Close><button disabled={saving}>保存主页</button></div>
        </form>
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </section>;
}

export function Downloads() {
  const [url, setUrl] = useState('');
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState(true);
  const [converting, setConverting] = useState(false);
  const [error, setError] = useState('');
  const [linkStatus, setLinkStatus] = useState('');
  const [authors, setAuthors] = useState([]);
  const [authorStatus, setAuthorStatus] = useState('正在读取作者…');
  const field = useRef(null);
  const polling = useRef(null);
  const authorRequest = useRef(0);

  async function loadAuthors(message = '') {
    const id = ++authorRequest.current;
    try {
      const data = await request(authorsRoute);
      if (id !== authorRequest.current) return;
      setAuthors(data.authors);
      setAuthorStatus(message || (data.authors.length ? '' : '目前没有作者。'));
    } catch (failure) {
      if (id === authorRequest.current) setAuthorStatus(failure.message);
    }
  }

  function accept(next, submitted) {
    setJob(next);
    setBusy(next?.state === 'running');
    if (next) setUrl(current => !current || current === submitted ? next.url : current);
    if (next?.state === 'running') polling.current = setTimeout(() => refresh(true), 1000);
  }

  async function refresh(wasRunning = false, active = () => true) {
    try {
      const { download } = await request(downloadRoute);
      if (!active()) return;
      setError('');
      accept(download);
      if (wasRunning && download?.state !== 'running') loadAuthors();
    } catch (failure) {
      if (!active()) return;
      setError(failure.message);
      if (failure.status !== 403 && failure.status !== 401) {
        polling.current = setTimeout(() => refresh(wasRunning), 2500);
      }
    }
  }

  useEffect(() => {
    let active = true;
    refresh(false, () => active);
    loadAuthors();
    return () => {
      active = false;
      clearTimeout(polling.current);
    };
  }, []);

  async function start(body, link) {
    if (busy) return;
    clearTimeout(polling.current);
    setBusy(true);
    setError('');
    setLinkStatus('');
    setUrl(link);
    try {
      const { download } = await request(downloadRoute, body);
      accept(download, link);
      if (download?.state !== 'running') loadAuthors();
    } catch (failure) {
      setError(failure.message);
      if (failure.status === 409) polling.current = setTimeout(() => refresh(true), 1000);
      else setBusy(failure.status === 403);
    }
  }

  async function convert() {
    if (!field.current.reportValidity()) return;
    const text = field.current.value;
    setError('');
    setLinkStatus('');
    setConverting(true);
    try {
      const { url: converted } = await request('/api/download-link', { text });
      if (field.current?.value === text) {
        setUrl(converted);
        setLinkStatus('已提取抖音链接。');
      }
    } catch (failure) {
      if (field.current?.value === text) setError(failure.message);
    } finally {
      setConverting(false);
    }
  }

  const total = job?.total ? Math.max(job.total, job.processed) : 0;
  const result = job?.summary;
  return <Layout title="下载作者视频"><div className="download-layout">
      <section className="panel stack download-composer">
        <h2>新建下载</h2>
        <form className="stack" onSubmit={event => { event.preventDefault(); start({ url }, url); }}>
          <Field id="download-link" label="抖音主页链接或分享文案"><textarea id="download-link" ref={field}
            required maxLength={2048} rows={3} placeholder="粘贴抖音主页链接或完整分享文案" value={url}
            onChange={event => { setUrl(event.target.value); setLinkStatus(''); }} /></Field>
          <div className="actions"><button disabled={busy}>开始下载</button><button type="button" className="secondary" onClick={convert} disabled={converting}>转换链接</button></div>
          <p role="status">{linkStatus}</p><p className="error" role="alert">{error}</p>
        </form>
      {job && <section className="task-feedback stack" aria-label="下载任务"><h3>{job.state === 'running' ? '当前任务' : '最近任务'}</h3>
        <p role="status">{job.message}{job.homepageSaveFailed && '。主页保存失败，可在名单中手动填写。'}</p>
        {job.state === 'running' && <Progress.Root className="progress" max={total || 100}
          value={total ? job.processed : null} aria-label="作品处理进度">
          <Progress.Indicator style={{ width: total ? (job.processed / total * 100) + '%' : undefined }} />
        </Progress.Root>}
        <p>{result ? '下载 ' + result.downloaded + ' · 已有 ' + result.skipped + ' · 失败 ' + result.failed :
          total ? '已处理 ' + job.processed + ' / ' + total + ' 条作品' : ''}</p>
      </section>}
      </section>
    <div className="download-authors"><AuthorList authors={authors} status={authorStatus} busy={busy} start={start} reload={loadAuthors} /></div>
    <DouyinLogin />
  </div></Layout>;
}
