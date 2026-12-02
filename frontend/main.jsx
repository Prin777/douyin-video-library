import { createRoot } from 'react-dom/client';
import { Login } from './login';
import { Downloads } from './downloads';
import { Roles } from './roles';
import { Player } from './player';
import './ui.css';
import './player.css';
import './workspace.css';

const pages = {
  '/': [Player, '本地视频库'],
  '/login': [Login, '登录视频库'],
  '/download': [Downloads, '下载 · 本地视频库'],
  '/roles': [Roles, '角色配置 · 本地视频库'],
};
const [Page, title] = pages[location.pathname] || pages['/'];
document.title = title;
if (Page !== Player) document.body.classList.add('workspace-theme');
createRoot(document.getElementById('app')).render(<Page />);
