function profileUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('请填写抖音个人主页链接');
  const link = new URL(value.trim());
  if (link.protocol !== 'https:' || link.username || link.password || link.port ||
      !((link.hostname === 'www.douyin.com' && /^\/user\/[\w-]+\/?$/.test(link.pathname)) ||
        (link.hostname === 'v.douyin.com' && /^\/[\w-]+\/?$/.test(link.pathname)))) {
    throw new Error('请填写抖音个人主页链接');
  }
  return link.origin + link.pathname;
}

module.exports = profileUrl;
