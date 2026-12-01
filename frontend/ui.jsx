import { useId, useRef } from 'react';
import { AlertDialog, Checkbox, DropdownMenu, Label } from 'radix-ui';

export async function request(path, body) {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 401 && path !== '/api/login') {
    location.replace('/login?next=' + encodeURIComponent(location.pathname));
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '请求失败');
    error.status = response.status;
    throw error;
  }
  return data;
}

export function Layout({ title, children }) {
  return <>
    <header className="topbar"><div className="shell topbar-content">
      <a className="brand" href="/">本地视频库</a>
      <nav aria-label="页面导航">
        {[['/', '播放'], ['/download', '下载'], ['/roles', '角色配置']].map(([path, label]) =>
          <a key={path} href={path} aria-current={location.pathname === path ? 'page' : undefined}>{label}</a>)}
      </nav>
    </div></header>
    <main className="shell admin" aria-label={title}>{children}</main>
  </>;
}

export function Field({ label, children, id }) {
  return <div className="field"><Label.Root htmlFor={id}>{label}</Label.Root>{children}</div>;
}

export function Check({ children, ...props }) {
  const id = useId();
  return <div className="check-row">
    <Checkbox.Root id={id} className="check" {...props}>
      <Checkbox.Indicator>✓</Checkbox.Indicator>
    </Checkbox.Root>
    <Label.Root htmlFor={id}>{children}</Label.Root>
  </div>;
}

export function RowMenu({ name, actions, disabled }) {
  const trigger = useRef(null);
  return <DropdownMenu.Root modal={false}>
    <DropdownMenu.Trigger ref={trigger} className="secondary menu-trigger" aria-label={name} disabled={disabled}>⋯</DropdownMenu.Trigger>
    <DropdownMenu.Portal><DropdownMenu.Content className="row-menu" align="end" sideOffset={6} collisionPadding={12}>
      {actions.map(({ label, select, href, danger, external }) => href
        ? <DropdownMenu.Item key={label} className="option" asChild><a href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined}>{label}</a></DropdownMenu.Item>
        : <DropdownMenu.Item key={label} className={danger ? 'option destructive' : 'option'} onSelect={() => select(trigger.current)}>{label}</DropdownMenu.Item>)}
    </DropdownMenu.Content></DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

export function Confirm({ label, title, description, onConfirm, onDismiss, restoreFocus }) {
  return <AlertDialog.Root open onOpenChange={open => { if (!open) onDismiss(); }}>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="overlay" />
      <AlertDialog.Content className="modal" onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
        <AlertDialog.Title>{title}</AlertDialog.Title>
        <AlertDialog.Description>{description}</AlertDialog.Description>
        <div className="actions">
          <AlertDialog.Cancel className="secondary">取消</AlertDialog.Cancel>
          <AlertDialog.Action className="danger" onClick={onConfirm}>确认{label}</AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}
