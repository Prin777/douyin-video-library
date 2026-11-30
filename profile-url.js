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

function sharedProfileUrl(text) {
  if (typeof text === 'string' && text.length <= 2048) {
    const candidates = text.match(/https(?:\\)?:\/\/[^\s<>"'，。！？；、（）【】《》]+/gi) || [];
    for (const candidate of candidates) {
      try {
        return profileUrl(candidate.replace(/\\:/, ':').replace(/[),.!;:\]}]+$/, ''));
      } catch {
        // Skip other URLs in the share message.
      }
    }
  }
  throw new Error('未找到抖音主页链接，请粘贴主页分享文案或链接');
}

module.exports = profileUrl;
module.exports.sharedProfileUrl = sharedProfileUrl;
