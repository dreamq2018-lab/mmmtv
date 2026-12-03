import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
const registrationPage = readFileSync(join(process.cwd(), 'register.html'), 'utf8');
const stationMarkup = html.split('  const stations = [')[1].split('  ].filter(Boolean);')[0];
const channels = [...stationMarkup.matchAll(/channelUrl: '(https:\/\/www\.youtube\.com\/[^']+)'/g)]
  .map(([, url]) => ({ url }));

function latestFromVideosTab(html) {
  const json = html.match(/var ytInitialData\s*=\s*([\s\S]*?);\s*<\/script>/)?.[1];
  if (!json) return null;
  const data = JSON.parse(json);
  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const tab = tabs?.find(({ tabRenderer }) =>
    tabRenderer?.selected &&
    tabRenderer.endpoint?.commandMetadata?.webCommandMetadata?.url?.endsWith('/videos')
  )?.tabRenderer;
  const items = tab?.content?.richGridRenderer?.contents ?? [];
  for (const item of items) {
    const content = item.richItemRenderer?.content;
    const lockup = content?.lockupViewModel;
    const renderer = content?.videoRenderer;
    const videoId = lockup?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? lockup.contentId : renderer?.videoId;
    const title = lockup?.metadata?.lockupMetadataViewModel?.title?.content ??
      renderer?.title?.runs?.map(run => run.text).join('') ?? renderer?.title?.simpleText;
    if (videoId && /^[\w-]{11}$/.test(videoId) && title) return { videoId, title };
  }
  return null;
}

async function fetchLatest(channel) {
  const url = new URL(channel.url);
  const parts = url.pathname.split('/').filter(Boolean);
  url.pathname = '/' + parts.slice(0, parts[0]?.startsWith('@') ? 1 : 2).join('/') + '/videos';
  url.search = '';
  url.hash = '';
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  return latestFromVideosTab(await response.text());
}

let cachedUpdates;
let cacheExpires = 0;

function normalizeChannel(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(url.hostname) ||
        url.username || url.password || url.port) return null;
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const length = parts[0]?.startsWith('@') ? 1 : 2;
    if (parts.length < length || parts.length > length + 1 ||
        (parts.length > length && !['featured', 'videos', 'shorts', 'streams', 'playlists', 'community', 'about'].includes(parts[length]))) return null;
    const path = parts.slice(0, length);
    if (length === 1 ? !/^@[\p{L}\p{N}_.\p{M}-]{1,100}$/u.test(path[0])
      : !(['channel', 'c', 'user'].includes(path[0]) && /^[\p{L}\p{N}_.\p{M}-]{1,100}$/u.test(path[1]))) return null;
    if (path[0] === 'channel' && !/^UC[\w-]{22}$/.test(path[1])) return null;
    const origin = 'https://www.youtube.com/';
    return {
      url: origin + path.map(part => encodeURIComponent(part).replace(/^%40/, '@')).join('/'),
      key: path[0] === 'channel' ? path.join('/') : path.join('/').normalize('NFC').toLowerCase(),
    };
  } catch {
    return null;
  }
}

function registrationResponse(message = '', status = 200) {
  return new Response(registrationPage.replace('<!-- STATUS -->',
    message ? '<p class="status" role="status">' + message + '</p>' : ''), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

async function submitRegistration(request, query, deletion) {
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') {
    return registrationResponse('마이TV 등록게시판에서 신청해주세요.', 403);
  }
  if (!request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded') ||
      Number(request.headers.get('Content-Length')) > 8192) {
    return registrationResponse('신청 양식을 확인해주세요.', 400);
  }
  const body = await request.text();
  if (body.length > 8192) return registrationResponse('신청 내용이 너무 깁니다.', 413);
  const fields = new URLSearchParams(body);
  const name = fields.get('name')?.trim();
  const address = fields.get('url')?.trim();
  const channel = address && address.length <= 400 && normalizeChannel(address);
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name) || !channel) {
    return registrationResponse('채널명과 올바른 유튜브 채널 주소를 입력해주세요.', 400);
  }
  if (deletion) {
    const email = fields.get('email')?.trim().toLowerCase();
    const reason = fields.get('reason')?.trim() || '';
    const phone = fields.get('phone')?.trim() || '';
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || reason.length > 400) {
      return registrationResponse('회신 이메일을 확인해주세요. 삭제 사유는 400자까지 적을 수 있습니다.', 400);
    }
    if (phone && (!/^\+?[\d() -]{6,32}$/.test(phone) || phone.replace(/\D/g, '').length < 6)) {
      return registrationResponse('확인용 전화번호를 다시 확인해주세요.', 400);
    }
    try {
      const result = await query(
        'INSERT INTO channel_removal_requests (name, channel_url, channel_key, reply_email, reason, reply_phone) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT(channel_key, reply_email) DO NOTHING',
        [name, channel.url, channel.key, email, reason, phone]
      );
      return result.rowCount
        ? registrationResponse('삭제 요청을 접수했습니다. 운영자가 확인한 뒤 반영합니다.', 201)
        : registrationResponse('이미 같은 채널의 삭제 요청이 접수되어 있습니다.', 409);
    } catch {
      return registrationResponse('지금은 요청을 저장하지 못했습니다. 잠시 뒤 다시 시도해주세요.', 503);
    }
  }
  if (channels.some(({ url }) => normalizeChannel(url)?.key === channel.key)) {
    return registrationResponse('이미 마이TV에 등록된 채널입니다.', 409);
  }
  try {
    const result = await query(
      'INSERT INTO channel_requests (name, channel_url, channel_key) VALUES ($1, $2, $3) ON CONFLICT(channel_key) DO NOTHING',
      [name, channel.url, channel.key]
    );
    return result.rowCount
      ? registrationResponse('신청을 접수했습니다. 운영자가 확인한 뒤 등록합니다.', 201)
      : registrationResponse('이미 같은 채널의 신청이 접수되어 있습니다.', 409);
  } catch {
    return registrationResponse('지금은 신청을 저장하지 못했습니다. 잠시 뒤 다시 시도해주세요.', 503);
  }
}

export function registrationHandler(deletion, query) {
  return request => {
    if (request.method === 'GET') {
      if (!deletion) return registrationResponse();
      return new Response(null, { status: 302, headers: { Location: '/register#delete-request' } });
    }
    if (request.method === 'POST') return submitRegistration(request, query, deletion);
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  };
}

export async function latestVideos(request) {
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  }
  if (Date.now() >= cacheExpires) {
    const results = await Promise.allSettled(channels.map(fetchLatest));
    cachedUpdates = Object.fromEntries(results.flatMap((result, i) =>
      result.status === 'fulfilled' && result.value ? [[channels[i].url, result.value]] : []));
    const maxAge = Object.keys(cachedUpdates).length === channels.length ? 3600 : 120;
    cacheExpires = Date.now() + maxAge * 1000;
  }
  const maxAge = Math.max(0, Math.floor((cacheExpires - Date.now()) / 1000));
  return Response.json(cachedUpdates, {
    headers: {
      'Cache-Control': 'public, max-age=' + maxAge,
      'Vercel-CDN-Cache-Control': 'public, s-maxage=' + maxAge,
    },
  });
}
