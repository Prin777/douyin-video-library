import { useState } from 'react';
import { Check, Field, request } from './ui';

const android = location.protocol === 'https:' && / VideoLibraryAndroid\/[\d.]+$/.test(navigator.userAgent);

export function Login() {
  const [device, setDevice] = useState(android);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      await request('/api/login', { name: fields.get('name'), password: fields.get('password'), device });
      const next = new URLSearchParams(location.search).get('next');
      location.replace(['/download', '/roles'].includes(next) ? next : '/');
    } catch (error) {
      setMessage(error.message);
      setBusy(false);
    }
  }
  return <main className="login"><form className="panel stack" onSubmit={submit}>
    <h1>登录视频库</h1>
    <Field id="name" label="账号"><input id="name" name="name" autoComplete="username" required /></Field>
    <Field id="password" label="密码"><input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
    {android && <Check checked={device} onCheckedChange={setDevice}>在这台 Android 设备上保持登录</Check>}
    <button disabled={busy}>{busy ? '正在登录…' : '登录'}</button>
    <p className="error" role="alert">{message}</p>
  </form></main>;
}
