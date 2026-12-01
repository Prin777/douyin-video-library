import { useEffect, useRef, useState } from 'react';
import { Dialog, Select, Tabs } from 'radix-ui';
import { Check, Confirm, Field, Layout, RowMenu, request } from './ui';

function RoleSelect({ id, value, onChange, roles, placeholder, required, disabled }) {
  return <Select.Root value={value} onValueChange={onChange} required={required} disabled={disabled}>
    <Select.Trigger id={id} className="select"><Select.Value placeholder={placeholder} /><Select.Icon>⌄</Select.Icon></Select.Trigger>
    <Select.Portal><Select.Content className="options" position="popper"><Select.Viewport>
      {roles.map(role => <Select.Item key={role.name} value={role.name} className="option">
        <Select.ItemText>{role.name}</Select.ItemText><Select.ItemIndicator>✓</Select.ItemIndicator>
      </Select.Item>)}
    </Select.Viewport></Select.Content></Select.Portal>
  </Select.Root>;
}

const route = '/api/roles';
const matches = (name, query) => name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

function RoleEditor({ config, save, busy }) {
  const [draft, setDraft] = useState(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const current = config.roles.find(role => role.name === (draft ? draft.role : config.roles[0]?.name));
  const authors = draft?.authors ?? current?.authors ?? [];
  const selected = new Set(authors);
  const visible = [...new Set([...config.authors, ...(current?.authors || [])])].sort()
    .filter(author => matches(author, query) && (!onlySelected || selected.has(author)));
  const dirty = current && (authors.length !== current.authors.length || current.authors.some(author => !selected.has(author)));

  function choose(role) {
    setDraft({ role: role.name, authors: role.authors });
    setQuery('');
    setOnlySelected(false);
  }

  async function submit(event) {
    event.preventDefault();
    if (current && dirty) await save({ action: 'role', name: current.name, authors });
  }

  async function create(event) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name').trim().toLowerCase();
    if (!/^[\p{L}\p{N}_-]{1,40}$/u.test(name) || name === 'admin') return setError('请输入有效的角色名称。');
    if (config.roles.some(role => role.name === name)) return setError('该角色已存在。');
    setError('');
    if (await save({ action: 'role', name, authors: [], createOnly: true }, setError)) {
      choose({ name, authors: [] });
      setCreating(false);
    }
  }

  return <div className="role-layout">
    <section className="panel stack">
      <div className="section-heading"><h2>角色</h2>
        <Dialog.Root open={creating} onOpenChange={open => {
          if (busy) return;
          setCreating(open);
          if (open) setError('');
        }}>
          <Dialog.Trigger className="secondary" disabled={busy}>新建角色</Dialog.Trigger>
          <Dialog.Portal><Dialog.Overlay className="overlay" /><Dialog.Content className="modal">
            <Dialog.Title>新建角色</Dialog.Title>
            <Dialog.Description>创建后可设置该角色能观看的作者。</Dialog.Description>
            <form className="stack" onSubmit={create}>
              <Field id="role-name" label="角色名称"><input id="role-name" name="name" required maxLength={40} /></Field>
              <p className="error" role="alert">{error}</p>
              <div className="actions"><Dialog.Close type="button" className="secondary" disabled={busy}>取消</Dialog.Close><button disabled={busy}>创建角色</button></div>
            </form>
          </Dialog.Content></Dialog.Portal>
        </Dialog.Root>
      </div>
      {config.roles.length ? <ul className="role-list">{config.roles.map(role => <li key={role.name}>
        <button className="secondary" aria-pressed={current?.name === role.name} disabled={busy} onClick={() => choose(role)}>
          <span>{role.name}</span><small>{role.authors.length} 位作者</small>
        </button>
      </li>)}</ul> : <p>还没有角色。</p>}
    </section>
    <section className="panel stack">
      <h2>修改角色权限</h2>
      <form className="stack" onSubmit={submit}>
        <Field id="edit-role" label="选择角色"><RoleSelect id="edit-role" value={current?.name ?? ''}
          onChange={name => choose(config.roles.find(role => role.name === name))} roles={config.roles}
          placeholder="暂无可选角色" disabled={busy || !config.roles.length} /></Field>
        {current ? <><fieldset className="permission-list"><legend>可观看的作者 · 已选 {selected.size} 位</legend>
          <div className="filter-bar">
            <input type="search" aria-label="搜索可观看的作者" placeholder="搜索作者" value={query} onChange={event => setQuery(event.target.value)} />
            <Check checked={onlySelected} onCheckedChange={setOnlySelected}>仅看已选</Check>
          </div>
          {visible.length ? <div className="checks">{visible.map(author =>
            <Check key={author} checked={selected.has(author)} onCheckedChange={checked => setDraft({
              role: current.name, authors: checked ? [...authors, author] : authors.filter(item => item !== author),
            })}>{author}</Check>
          )}</div> : <p>{config.authors.length || authors.length ? '没有匹配的作者。' : '视频库还没有作者。'}</p>}
        </fieldset>
        <button disabled={busy || !dirty}>保存角色</button></> : <p>请先新建角色。</p>}
      </form>
    </section>
  </div>;
}

function Accounts({ config, save, busy, showRoles }) {
  const [query, setQuery] = useState('');
  const [editor, setEditor] = useState(null);
  const [role, setRole] = useState('');
  const [remove, setRemove] = useState(null);
  const [error, setError] = useState('');
  const returnTo = useRef(null);
  const addButton = useRef(null);
  const accounts = config.users.filter(account => matches(account.name, query) || matches(account.role, query));

  function edit(button, account = {}) {
    returnTo.current = button;
    setEditor(account);
    setRole(account.role ?? '');
    setError('');
  }

  function restoreFocus() {
    const button = returnTo.current;
    (button?.isConnected && !button.disabled ? button : addButton.current)?.focus();
  }

  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    if (!role) return setError('请选择角色');
    setError('');
    if (await save({ action: 'user', name: fields.get('name'), role, password: fields.get('password') }, setError)) setEditor(null);
  }

  return <section className="panel stack">
    <div className="section-heading"><h2>现有账号</h2>
      <button ref={addButton} disabled={busy} onClick={event => edit(event.currentTarget)}>新建账号</button>
    </div>
    {!config.roles.length && <p>创建角色后即可新增账号。</p>}
    <input type="search" aria-label="搜索账号" placeholder="搜索账号或角色" value={query} onChange={event => setQuery(event.target.value)} />
    {!accounts.length && <p>{config.users.length ? '没有匹配的账号。' : '还没有账号。'}</p>}
    <ul className="list compact-list">{accounts.map(account => <li key={account.name}>
      <div className="row-details"><strong>{account.name}</strong><small>{account.role}</small></div>
      <RowMenu name={account.name + ' 的操作'} disabled={busy} actions={[
        { label: '编辑账号', select: button => edit(button, account) },
        { label: '撤销登录', select: () => save({ action: 'revoke', name: account.name }) },
        { label: '移除账号', danger: true, select: button => { returnTo.current = button; setRemove(account); } },
      ]} />
    </li>)}</ul>
    {remove && <Confirm label="移除账号" title={'移除 ' + remove.name + '？'} description="该账号将无法登录视频库。"
      onConfirm={() => save({ action: 'remove', name: remove.name })} onDismiss={() => setRemove(null)} restoreFocus={restoreFocus} />}
    <Dialog.Root open={!!editor} onOpenChange={open => { if (!open && !busy) setEditor(null); }}>
      <Dialog.Portal><Dialog.Overlay className="overlay" /><Dialog.Content className="modal"
        onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
        <Dialog.Title>{editor?.name ? '编辑账号' : '新建账号'}</Dialog.Title>
        <Dialog.Description>{!config.roles.length ? '请先创建一个角色，再为新账号分配角色。'
          : editor?.name ? '密码留空时仅调整角色。' : '选择一个角色，密码至少 12 个字符。'}</Dialog.Description>
        {config.roles.length ? <form className="stack" onSubmit={submit}>
          <Field id="user-name" label="账号"><input id="user-name" name="name" maxLength={40} defaultValue={editor?.name} readOnly={!!editor?.name} required /></Field>
          <Field id="user-role" label="角色"><RoleSelect id="user-role" value={role} onChange={setRole} roles={config.roles} placeholder="选择角色" required /></Field>
          <Field id="user-password" label="密码"><input id="user-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={256} required={!editor?.name} /></Field>
          <p className="error" role="alert">{error}</p>
          <div className="actions"><Dialog.Close type="button" className="secondary" disabled={busy}>取消</Dialog.Close><button disabled={busy}>保存账号</button></div>
        </form> : <div className="actions">
          <Dialog.Close className="secondary">取消</Dialog.Close>
          <button onClick={() => { setEditor(null); showRoles(); }}>前往作者权限</button>
        </div>}
      </Dialog.Content></Dialog.Portal>
    </Dialog.Root>
  </section>;
}

export function Roles() {
  const [tab, setTab] = useState('roles');
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => { request(route).then(setConfig).catch(error => setStatus(error.message)); }, []);

  async function save(body, showError = setStatus) {
    setBusy(true);
    setStatus('');
    try {
      await request(route, body);
      setConfig(await request(route));
      setStatus({ revoke: '已撤销登录', remove: '已移除账号' }[body.action] ?? '已保存');
      return true;
    } catch (error) {
      showError(error.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <Layout title="角色配置">
    <p role="status">{status || (!config ? '正在读取配置…' : '')}</p>
    {config && <Tabs.Root value={tab} onValueChange={setTab}>
      <Tabs.List className="tabs" aria-label="角色配置"><Tabs.Trigger value="roles">作者权限</Tabs.Trigger><Tabs.Trigger value="users">账号管理</Tabs.Trigger></Tabs.List>
      <Tabs.Content value="roles" className="role-tab" forceMount><RoleEditor config={config} save={save} busy={busy} /></Tabs.Content>
      <Tabs.Content value="users"><Accounts config={config} save={save} busy={busy} showRoles={() => setTab('roles')} /></Tabs.Content>
    </Tabs.Root>}
  </Layout>;
}
