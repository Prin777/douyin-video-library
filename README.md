# Douyin Video Library

一个可在本机或私人服务器运行的视频库。支持按抖音作者主页批量下载视频，按作者归档，并在浏览器里滑动播放。

## 当前进度

- 本地播放器支持 MP4、WebM 和 M4V，可用触摸手势或键盘切换视频。
- 下载支持网页和命令行入口，两者共用本地登录状态。
- 下载后按作者整理文件，并写入标题、文案、发布时间和原链接等元数据。

## 待办

- 补充从全新环境安装到首次下载的验证步骤。
- 为主页链接解析和文件命名补充自动化测试。
- 完善下载失败时的提示与重试体验。

[项目讨论记录](PROJECT_NOTES.md)

## 快速开始

构建前端需要 Node.js 18 或更新版本，Docker 镜像使用 Node.js 22。在项目目录运行 `npm ci` 和 `npm run build` 构建前端，再设置 `AUTH_ORIGIN=http://127.0.0.1:8080`，运行 `node server.js`，以 `admin` 和默认密码 `123456` 登录 [本地视频库](http://127.0.0.1:8080)。把 MP4、WebM 或 M4V 放到 `videos/作者名/`，刷新后即可刷视频。手机上下滑，电脑可用方向键切换，空格暂停或继续。浏览器默认静音自动播放。

## 按抖音主页批量下载

服务启动后，管理员可打开 [下载页面](http://127.0.0.1:8080/download)，粘贴作者主页链接并查看进度。页面与命令行共用抖音登录状态。页面同时运行一个下载任务。 下载页会列出视频库中已有视频的作者和入库数量。可为已有作者补录主页，或新增待下载作者，之后从名单直接发起下载。入库数量按视频目录的第一层名称匹配。移出名单会清除保存的主页，已有视频仍保留。名单随鉴权数据持久化。

如果此目录已有 Windows 专用环境 `.douyin-runtime/venv`，直接运行 `node sync.js --login`，在打开的专属浏览器中登录抖音，再运行 `node sync.js`。下载器的登录状态保存在本机 `.douyin-runtime/data`，部署播放器时只需要复制播放器文件和视频目录。

1. 按 [douyin-download 的说明](https://github.com/SolitudeSailor/douyin-download) 安装源码版，确保在项目目录可以运行 `python -m douyin_tool --help`，再执行 `python -m douyin_tool --login`。也可以通过环境变量 `DOUYIN_PYTHON` 指定装有该模块的 Python 路径。
2. 复制 `accounts.example.json` 为 `accounts.json`，填入作者名和实际主页链接。每个作者占一项。
3. 确保已安装 FFmpeg 和 FFprobe，再在项目目录运行 `node sync.js`。视频放在 `videos/作者昵称/文案.mp4`。文件名从原始文案去掉话题标签和表情，遇到重名追加作品 ID，文案为空时使用作品 ID。MP4 会写入标题、作者、发布日期、完整文案和抖音原链接。Windows 上文件创建时间设为作品发布时间，新下载的 MP4 也会将话题写入「详细信息 → 标记」。其他系统使用文件修改时间保存发布时间。可用 `node sync.js 路径` 指定另一份账号清单。
4. 也可以在自己的电脑下载后，将视频目录复制到服务器。请仅归档允许下载且你有权保存的视频。

## 放到自己的服务器

### Docker 部署（Linux）

在项目目录构建镜像，或导入同标签的本地镜像包。Compose 将宿主机 `192.168.110.11:58080` 和 `127.0.0.1:58080` 都映射到同一个容器的 `8080`。浏览器可通过内网 `http://192.168.110.11:58080`、公网 `https://morris-pan.online` 或 `http://morris-pan.online:58080` 登录。三个入口共用账号与数据，分别建立浏览器会话。公网 HTTP 会明文传输密码、会话和提交的文件。可将 `AUTH_PUBLIC_HTTP_ORIGIN` 设为空来关闭该入口。更换公网域名时应同步更新 `AUTH_ORIGIN` 和 `AUTH_PUBLIC_HTTP_ORIGIN`。公网直连 HTTP 需要外部 TCP 58080 转发到 NAS 的局域网地址。若修改内网 IP，可设置 `LAN_ADDRESS`。公网 HTTPS 反向代理请转发到本机 `127.0.0.1:58080`。

| 宿主机目录 | 容器目录 |
| --- | --- |
| `/vol1/1000/Media/douyin/videos` | `/data/videos` |
| `/vol1/1000/Media/douyin/auth` | `/data/auth` |
| `/vol1/1000/Media/douyin/douyin` | `/data/douyin` |

确保目录已存在，且容器里的 `node` 用户（UID 1000）可读写。更新现有容器时，如果实际挂载不同，先在 Compose 同目录的 `.env` 设置 `VIDEO_PATH`、`AUTH_PATH` 或 `DOUYIN_DATA_PATH` 来沿用原目录。首次公网部署也可在 `.env` 设置 `AUTH_ORIGIN` 和自己的 `ADMIN_PASSWORD`。已有同名旧容器时，先停止并改名保留，再启动 Compose 容器。

```bash
docker build -t video-library:2026.11.20-r5 .
# 已有导出的镜像包时，可用 docker load -i video-library-2026.11.20-r5.tar 代替构建
docker compose up -d
```

#### 手动构建和启动

在服务器的项目目录构建镜像。将下面的 `VIDEO_PATH` 改成服务器上存放视频的绝对路径，视频仍按 `作者名/视频.mp4` 组织。部署账号需要能读写挂载目录。

```bash
docker build -t video-library:latest .

VIDEO_PATH="$HOME/video-library/videos"
DOUYIN_DATA_PATH="$HOME/video-library/douyin"
AUTH_PATH="$HOME/video-library/auth"
mkdir -p "$VIDEO_PATH" "$DOUYIN_DATA_PATH" "$AUTH_PATH"
chmod 700 "$DOUYIN_DATA_PATH" "$AUTH_PATH"
# 可选：首次启动时设置自己的管理员密码（6 到 256 字符）
# 未设置时，管理员 admin 的初始密码为 123456。公网部署请设置自己的密码。

docker run -d --name video-library --restart unless-stopped \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:58080:8080 -p 192.168.110.11:58080:8080 \
  -e AUTH_ORIGIN=https://morris-pan.online -e ADMIN_PASSWORD \
  -e WEB_SESSION_SECONDS=86400 \
  --mount "type=bind,src=$VIDEO_PATH,dst=/data/videos" \
  --mount "type=bind,src=$DOUYIN_DATA_PATH,dst=/data/douyin" \
  --mount "type=bind,src=$AUTH_PATH,dst=/data/auth" \
  video-library:latest
unset ADMIN_PASSWORD

curl --fail http://127.0.0.1:58080/login
```

在服务器的 HTTPS 反向代理中，把 `https://morris-pan.online` 的全部路径转发到 `http://127.0.0.1:58080`。给域名配置有效的 TLS 证书。若修改公网域名，需同步调整 `AUTH_ORIGIN` 和 Android 客户端入口。若已有容器占用端口，替换容器前确认视频和抖音数据的原挂载路径，并继续复用这些路径。

登录 `admin` 后，可以在 `/roles` 添加角色、勾选作者、创建账号或撤销普通账号的登录。管理员能看全部作者，并可使用 `/download`。作者按视频目录第一层目录名匹配，新增或改名后的作者需要在角色配置里更新。直接放在视频根目录的文件归入「未分类」。

网页会话默认 24 小时过期，服务重启也会清空网页会话。Android 1.2 登录时默认勾选保持登录。服务端设备会话没有固定到期日，WebView Cookie 每次通过鉴权时续期 365 天。长时间未用、清除应用数据、主动退出或撤销登录后需要重新登录。重建容器时保留 `/data/auth`，其中存有账号、角色和 Android 会话。使用一个服务实例访问该目录。

下载需要有效的抖音登录状态。先在 Windows 项目目录运行 `node sync.js --login`，在打开的浏览器登录抖音。然后用网站管理员账号打开 HTTPS 下载页，在「抖音登录状态」选择 `.douyin-runtime/data/config.yaml` 并导入。容器将登录字段保存到挂载目录 `/data/douyin/config.yaml`，保留容器已有的其他下载配置。登录失效后可重复导入。也可以通过 SSH 将登录文件复制到服务器的 `DOUYIN_DATA_PATH`。文件含登录信息，应保存在镜像之外。

如果 Docker Hub 连接超时，可使用 `docker build --build-arg NODE_IMAGE=public.ecr.aws/docker/library/node:22-bookworm-slim -t video-library:latest .`。如果已有导出的镜像文件，在服务器用 `docker load -i video-library.tar` 代替构建命令。

### 直接运行

服务默认监听 `127.0.0.1:8080`。可用 `VIDEO_DIR`、`PORT` 和 `AUTH_FILE` 分别指定视频目录、监听端口和持久化鉴权文件。远程部署请通过 HTTPS 反向代理访问，并把 `AUTH_ORIGIN` 设置为公开的 HTTPS 地址。
