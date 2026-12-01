import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, Toggle } from 'radix-ui';
import { request, RowMenu } from './ui';

function Preview({ url }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    let source;
    let timeout;
    function finish() {
      clearTimeout(timeout);
      if (!source) return;
      const video = source;
      source = null;
      video.removeAttribute('src');
      video.load();
    }
    function paint() {
      if (!source?.videoWidth) return;
      const scale = Math.min(canvas.width / source.videoWidth, canvas.height / source.videoHeight);
      const width = source.videoWidth * scale;
      const height = source.videoHeight * scale;
      canvas.getContext('2d').drawImage(source, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      finish();
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      source = document.createElement('video');
      source.preload = 'auto';
      source.addEventListener('error', finish, { once: true });
      source.addEventListener('loadeddata', () => {
        if (!source) return;
        if (Number.isFinite(source.duration) && source.duration > .1) {
          source.currentTime = source.duration * (.1 + Math.random() * .8);
        } else paint();
      }, { once: true });
      source.addEventListener('seeked', paint, { once: true });
      timeout = setTimeout(finish, 10000);
      source.src = url;
    });
    observer.observe(canvas);
    return () => { observer.disconnect(); finish(); };
  }, [url]);
  return <canvas ref={ref} width={240} height={180} aria-hidden="true" />;
}

function shuffle(items) {
  const queue = [...items];
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  return queue;
}

export function Player() {
  const [items, setItems] = useState([]);
  const [selection, setSelection] = useState(null);
  const [admin, setAdmin] = useState(false);
  const [status, setStatus] = useState('正在读取视频…');
  const [hint, setHint] = useState('');
  const [sound, setSound] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [profile, setProfile] = useState(null);
  const video = useRef(null);
  const feed = useRef(null);
  const sheet = useRef(null);
  const profileTrigger = useRef(null);
  const back = useRef(null);
  const first = useRef(null);
  const resume = useRef(false);
  const pointer = useRef(null);
  const wheelTime = useRef(-Infinity);
  const hintTimer = useRef(null);
  const history = useRef({ queue: [], items: [], index: -1 });
  const current = selection?.item;
  const authors = useMemo(() => {
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.author)) groups.set(item.author, []);
      groups.get(item.author).push(item);
    }
    return groups;
  }, [items]);

  useEffect(() => {
    request('/api/account').then(account => setAdmin(account.admin)).catch(() => {});
    request('/api/videos').then(videos => {
      setItems(videos);
      setStatus(videos.length ? '' : '视频库为空。');
      if (videos.length) nextRandom(videos);
    }).catch(() => setStatus('读取视频失败，请刷新重试。'));
    return () => clearTimeout(hintTimer.current);
  }, []);

  useEffect(() => {
    if (!current) return;
    const element = video.current;
    element.play().catch(() => {});
    if (selection.direction && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      element.getAnimations().forEach(animation => animation.cancel());
      const transform = { left: 'translateX(10%)', right: 'translateX(-10%)', up: 'translateY(10%)' };
      element.animate([{ transform: transform[selection.direction], opacity: .5 }, { transform: 'none', opacity: 1 }],
        { duration: 180, easing: 'ease-out' });
    }
  }, [current]);

  function show(item, direction) {
    if (!item) return;
    if (item !== current) {
      setStatus('');
      setCanFullscreen(false);
    }
    setSelection({ item, direction });
  }

  function nextRandom(videos = items) {
    if (!videos.length) return;
    const state = history.current;
    while (state.index < state.items.length - 1) {
      const next = state.items[++state.index];
      if (next !== current) return show(next, 'up');
    }
    if (videos.length > 1 && state.queue.length === 1 && state.queue[0] === current) state.queue.pop();
    if (!state.queue.length) state.queue = shuffle(videos);
    const last = state.queue.length - 1;
    if (last > 0 && state.queue[last] === current) {
      [state.queue[0], state.queue[last]] = [state.queue[last], state.queue[0]];
    }
    const next = state.queue.pop();
    state.items.push(next);
    state.index++;
    show(next, 'up');
  }

  function previousRandom() {
    const state = history.current;
    if (state.index > 0) show(state.items[--state.index], 'up');
  }

  function stepAuthor(step) {
    const works = authors.get(current.author);
    show(works[(works.indexOf(current) + step + works.length) % works.length], step > 0 ? 'left' : 'right');
    if (works.length < 2) {
      setHint('这个作者只有一条视频');
      clearTimeout(hintTimer.current);
      hintTimer.current = setTimeout(() => setHint(''), 1700);
    }
  }

  function togglePlayback() {
    if (video.current.paused) video.current.play().catch(() => {});
    else video.current.pause();
  }

  useEffect(() => {
    const element = feed.current;
    function wheel(event) {
      if (!current || profile) return;
      event.preventDefault();
      const now = performance.now();
      if (now - wheelTime.current < 380 || Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) < 5) return;
      wheelTime.current = now;
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) stepAuthor(event.deltaX > 0 ? 1 : -1);
      else if (event.deltaY > 0) nextRandom();
      else previousRandom();
    }
    function keydown(event) {
      if (!current || profile || event.defaultPrevented || event.target.closest('[role="menu"]') ||
        (event.key === ' ' && event.target.closest('button,a'))) return;
      const action = {
        ArrowDown: () => nextRandom(), ArrowUp: previousRandom,
        ArrowRight: () => stepAuthor(1), ArrowLeft: () => stepAuthor(-1), ' ': togglePlayback,
      }[event.key];
      if (action) {
        event.preventDefault();
        if (!event.repeat) action();
      }
    }
    element.addEventListener('wheel', wheel, { passive: false });
    document.addEventListener('keydown', keydown);
    return () => {
      element.removeEventListener('wheel', wheel);
      document.removeEventListener('keydown', keydown);
    };
  }, [current, items, profile]);

  function openProfile(event, author) {
    profileTrigger.current = event.currentTarget;
    resume.current = !video.current.paused;
    video.current.pause();
    setProfile({ author, fromHome: false });
  }

  function closeProfile() {
    setProfile(null);
    if (resume.current) video.current.play().catch(() => {});
  }

  useEffect(() => {
    if (profile?.fromHome) {
      sheet.current.scrollTop = 0;
      (profile.author === null ? first : back).current?.focus();
    }
  }, [profile]);

  async function fullscreen() {
    const element = video.current;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await element.requestFullscreen();
      else element.webkitEnterFullscreen?.();
    } catch {
      if (element.webkitSupportsFullscreen) element.webkitEnterFullscreen();
    }
  }

  async function logout() {
    try { await request('/api/logout', {}); location.replace('/login'); }
    catch (error) { setStatus(error.message); }
  }

  const works = profile?.author == null ? [] : authors.get(profile.author);
  const sameAuthor = current ? authors.get(current.author) : [];
  return <>
    <main id="feed" ref={feed} aria-label="随机视频流"
      onPointerDown={event => {
        if (!current || !event.isPrimary || event.button !== 0 ||
          !event.currentTarget.contains(event.target) || event.target.closest('button,a')) return;
        pointer.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerCancel={() => { pointer.current = null; }}
      onPointerUp={event => {
        const start = pointer.current;
        if (!start || start.id !== event.pointerId) return;
        pointer.current = null;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 44) stepAuthor(dx < 0 ? 1 : -1);
        else if (Math.abs(dy) >= Math.abs(dx) && dy < -44) nextRandom();
        else if (Math.abs(dy) >= Math.abs(dx) && dy > 44) previousRandom();
        else if (Math.hypot(dx, dy) < 10) togglePlayback();
      }}>
      <video ref={video} src={current?.url} playsInline loop muted={!sound} preload="metadata" aria-label="当前视频"
        onLoadedMetadata={event => {
          const element = event.currentTarget;
          setCanFullscreen(element.videoWidth > element.videoHeight && !!(document.fullscreenEnabled || element.webkitSupportsFullscreen));
        }}
        onError={() => {
          request('/api/account').catch(() => {});
          setStatus('这条视频无法播放，可以上滑切换。');
        }} />
      <header><strong>随机刷</strong>
        <button disabled={!authors.size} onClick={event => openProfile(event, null)}>作者</button>
        {admin && <><a className="player-desktop-action" href="/download">下载</a><a className="player-desktop-action" href="/roles">角色</a></>}
        <button className="player-desktop-action" onClick={logout}>退出</button>
        <div className="player-mobile-menu"><RowMenu name="管理菜单" actions={[
          ...(admin ? [{ label: '下载', href: '/download' }, { label: '角色配置', href: '/roles' }] : []),
          { label: '退出', select: logout },
        ]} /></div>
      </header>
      {status && <p id="status" role="status">{status}</p>}
      {hint && <p id="hint" role="status">{hint}</p>}
      {current && <section className="info">
        <div className="caption">
          {['left', 'right'].includes(selection.direction) && <small id="position" aria-live="polite">
            {sameAuthor.indexOf(current) + 1} / {sameAuthor.length}</small>}
          <strong>@{current.author}</strong><p>{current.title}</p>
        </div>
        <div className="controls">
          <button className="avatar" aria-label={'查看 ' + current.author + ' 的作品'} onClick={event => openProfile(event, current.author)}>
            {[...current.author][0] || '作'}</button>
          {canFullscreen && <button onClick={fullscreen}>全屏</button>}
          <Toggle.Root className="sound" pressed={sound} onPressedChange={setSound} aria-label="声音">{sound ? '有声' : '静音'}</Toggle.Root>
        </div>
      </section>}
    </main>
    <Dialog.Root open={!!profile} onOpenChange={open => { if (!open) closeProfile(); }}>
      <Dialog.Portal><Dialog.Overlay className="overlay" />
        <Dialog.Content ref={sheet} className="profile" onCloseAutoFocus={event => {
          event.preventDefault();
          profileTrigger.current?.focus();
        }}>
          <div className="author-heading"><div>
            {profile?.author != null && profile.fromHome && <button id="back" ref={back} onClick={() => setProfile({ author: null, fromHome: true })}>返回作者列表</button>}
            <Dialog.Title>{profile?.author ?? '所有作者'}</Dialog.Title>
            <Dialog.Description id="author-count">{profile?.author == null ? authors.size + ' 位作者' : works.length + ' 条视频'}</Dialog.Description>
          </div><Dialog.Close id="close">关闭</Dialog.Close></div>
          <ul id="works">{profile?.author == null
            ? [...authors].map(([author, entries], index) => <li key={author}><button ref={index === 0 ? first : undefined}
              onClick={() => setProfile({ author, fromHome: true })}><span>{author} · {entries.length} 条</span></button></li>)
            : works.map(item => <li key={item.url}><button aria-current={item === current ? 'true' : undefined}
              onClick={() => { closeProfile(); show(item, 'left'); }}><Preview url={item.url} /><span>{item.title}</span></button></li>)}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
