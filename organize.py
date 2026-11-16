import asyncio
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import NamedTemporaryFile

from douyin_tool import config, core


EMOJI = re.compile(
    r'[#*0-9]\ufe0f?\u20e3|'
    r'[\U0001f000-\U0001faff\U000e0020-\U000e007f\u2300-\u23ff'
    r'\u2600-\u27bf\u200d\ufe0e\ufe0f]|'
    r'[\u00a9\u00ae\u203c\u2049\u2122\u2139\u2194-\u2199\u21a9\u21aa'
    r'\u25aa\u25ab\u25b6\u25c0\u25fb-\u25fe\u2934\u2935\u2b05-\u2b07'
    r'\u2b1b\u2b1c\u2b50\u2b55\u3030\u303d\u3297\u3299]'
)
TOPIC = re.compile(r'[#＃]([^\s#＃]+)')


def enrich_mp4(source, item, title, ffmpeg, ffprobe):
    timestamp = int(item['create_time'])
    author = item.get('author') or {}
    published = datetime.fromtimestamp(timestamp, timezone(timedelta(hours=8)))
    source_url = 'https://www.douyin.com/video/' + str(item['aweme_id'])
    probe = subprocess.run(
        [ffprobe, '-v', 'error', '-show_entries', 'format_tags', '-of', 'json', str(source)],
        check=True, capture_output=True, encoding='utf-8',
    )
    existing = json.loads(probe.stdout).get('format', {}).get('tags', {})
    original_comment = re.search(r'(?:^|\n)(vid:[^\r\n]+)', existing.get('comment', ''))
    tags = {
        'title': title,
        'artist': author.get('nickname') or '',
        'date': published.date().isoformat(),
        'creation_time': published.astimezone(timezone.utc).isoformat(),
        'description': item.get('desc') or '',
        'comment': source_url + ('\n' + original_comment[1] if original_comment else ''),
    }
    # MP4 stores creation_time in UTC and reports it with fractional seconds.
    existing_creation = existing.pop('creation_time', None)
    if existing_creation:
        try:
            existing['creation_time'] = datetime.fromisoformat(existing_creation).isoformat()
        except ValueError:
            pass
    if all(existing.get(key, '') == value for key, value in tags.items()):
        return

    with NamedTemporaryFile(dir=source.parent, prefix='.metadata-', suffix='.mp4', delete=False) as handle:
        temporary = Path(handle.name)
    try:
        command = [ffmpeg, '-v', 'error', '-nostdin', '-y', '-i', str(source), '-map', '0', '-c', 'copy']
        for key, value in tags.items():
            command.extend(['-metadata', f'{key}={value.replace(chr(0), "")}'])
        command.extend(['-movflags', '+faststart', '-f', 'mp4', str(temporary)])
        subprocess.run(command, check=True, capture_output=True)
        keywords = list(dict.fromkeys(
            topic['hashtag_name'] for topic in (item.get('text_extra') or []) if topic.get('hashtag_name')
        )) or list(dict.fromkeys(TOPIC.findall(item.get('desc') or '')))
        if keywords and os.name == 'nt':
            from windows_tags import write_keywords
            write_keywords(temporary, keywords)
        set_publish_time(temporary, timestamp)
        temporary.replace(source)
    finally:
        temporary.unlink(missing_ok=True)


def clean_name(text, fallback, limit):
    text = re.sub(r'[<>:"/\\|?*\x00-\x1f]', ' ', text)
    text = re.sub(r'\s{2,}', '　', text).strip(' .　')[:limit].rstrip(' .　')
    if re.match(r'^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)', text, re.I):
        text = '_' + text
    return text or fallback


def set_publish_time(file, timestamp):
    os.utime(file, (file.stat().st_atime, timestamp))
    if os.name == 'nt':
        import ctypes
        from ctypes import wintypes
        import msvcrt

        ticks = (timestamp + 11644473600) * 10_000_000
        creation = wintypes.FILETIME(ticks & 0xffffffff, ticks >> 32)
        set_file_time = ctypes.WinDLL('kernel32', use_last_error=True).SetFileTime
        set_file_time.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.FILETIME),
                                  ctypes.POINTER(wintypes.FILETIME), ctypes.POINTER(wintypes.FILETIME)]
        set_file_time.restype = wintypes.BOOL
        with file.open('r+b') as handle:
            if not set_file_time(msvcrt.get_osfhandle(handle.fileno()), ctypes.byref(creation), None, None):
                raise ctypes.WinError(ctypes.get_last_error())


def organize(root, legacy, scope, items, ffmpeg, ffprobe):
    count = 0
    for work_id, recorded in config.load_history().get(scope, {}).items():
        source = (root / recorded).resolve()
        if not source.is_file():
            source = (legacy / recorded).resolve()
        if not source.is_relative_to(root) or not source.is_file():
            continue
        item = items.get(work_id)
        if item is None:
            print(f'未取得作品 {work_id} 的详情，保留原文件', flush=True)
            config.mark_downloaded(root, scope, {work_id: str(source)})
            continue
        author = item.get('author') or {}
        directory = root / clean_name(author.get('nickname') or '', '作者-' + str(author.get('uid') or '未知'), 45)
        caption = TOPIC.sub('', EMOJI.sub('', item.get('desc') or ''))
        title = clean_name(caption, '作品-' + work_id, 130)
        target = directory / (title + source.suffix.lower())
        if target.exists() and target.resolve() != source:
            target = directory / (title + '_' + work_id + source.suffix.lower())
            if target.exists() and target.resolve() != source:
                raise FileExistsError(target)
        directory.mkdir(exist_ok=True)
        if not directory.resolve().is_relative_to(root):
            raise ValueError(f'作者目录位于视频库之外：{directory}')
        if source.suffix.lower() == '.mp4':
            enrich_mp4(source, item, title, ffmpeg, ffprobe)
        set_publish_time(source, int(item['create_time']))
        if target.resolve() != source:
            source.rename(target)
            try:
                config.mark_downloaded(root, scope, {work_id: str(target)})
            except Exception:
                target.rename(source)
                raise
        elif recorded != target.relative_to(root).as_posix():
            config.mark_downloaded(root, scope, {work_id: str(target)})
        count += 1
    return count


async def main(root, legacy, url):
    ffmpeg = os.environ.get('DOUYIN_FFMPEG') or shutil.which('ffmpeg')
    ffprobe = shutil.which('ffprobe')
    if ffmpeg and not ffprobe:
        sibling = Path(ffmpeg).with_name('ffprobe.exe' if os.name == 'nt' else 'ffprobe')
        if sibling.is_file():
            ffprobe = str(sibling)
    if not ffmpeg or not ffprobe:
        raise RuntimeError('请安装 FFmpeg 和 FFprobe，供写入和校验 MP4 详细信息')
    core._prepare_f2_env()
    from f2.apps.douyin.handler import DouyinHandler
    from f2.apps.douyin.utils import SecUserIdFetcher

    sec_id = core.extract_sec_user_id(url) or await SecUserIdFetcher.get_sec_user_id(url)
    scope = 'post:' + sec_id
    cfg = {**config.load_config(), 'download_dir': str(root), 'naming': '{aweme_id}'}
    items = {}
    async with core._managed_handler(DouyinHandler, core.build_kwargs(cfg, mode='post')) as handler:
        async for page in handler.fetch_user_post_videos(sec_id, min_cursor=0, max_cursor=0, page_counts=20):
            for item in page._get_attr_value('$.aweme_list') or []:
                items[str(item['aweme_id'])] = item
    if not items:
        raise RuntimeError('未取得作品列表，请检查登录状态')
    print(f'已找到 {len(items)} 条作品，正在检查本地视频', flush=True)
    count = organize(root, legacy, scope, items, ffmpeg, ffprobe)
    print(f'已整理 {count} 个已有视频', flush=True)
    result = await core.download_user_posts('https://www.douyin.com/user/' + sec_id, cfg, max_counts=0,
                                            on_progress=lambda _, __, message: print(message, flush=True))
    if result['download_count']:
        organize(root, legacy, scope, items, ffmpeg, ffprobe)
    print(f"下载 {result['download_count']}，跳过 {len(result['skipped'])}，失败 {len(result['failed'])}")
    return bool(result['failed'])


if __name__ == '__main__':
    root, legacy = (Path(arg).resolve() for arg in sys.argv[1:3])
    sys.exit(asyncio.run(main(root, legacy, sys.argv[3])))
