import { channels, registrationPage } from './content.js';

function videosFromVideosTab(html) {
  const json = html.match(/var ytInitialData\s*=\s*([\s\S]*?);\s*<\/script>/)?.[1];
  if (!json) return [];
  const data = JSON.parse(json);
  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const tab = tabs?.find(({ tabRenderer }) =>
    tabRenderer?.selected &&
    tabRenderer.endpoint?.commandMetadata?.webCommandMetadata?.url?.endsWith('/videos')
  )?.tabRenderer;
  const items = tab?.content?.richGridRenderer?.contents ?? [];
  const videos = new Map();
  for (const item of items) {
    const content = item.richItemRenderer?.content;
    const lockup = content?.lockupViewModel;
    const renderer = content?.videoRenderer;
    const videoId = lockup?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? lockup.contentId : renderer?.videoId;
    const title = lockup?.metadata?.lockupMetadataViewModel?.title?.content ??
      renderer?.title?.runs?.map(run => run.text).join('') ?? renderer?.title?.simpleText;
    if (videoId && /^[\w-]{11}$/.test(videoId) && title && !videos.has(videoId)) {
      videos.set(videoId, { videoId, title });
    }
    if (videos.size === 9) break;
  }
  return [...videos.values()];
}

async function fetchLatest(channel) {
  const url = new URL(channel.url);
  const parts = url.pathname.split('/').filter(Boolean);
  url.pathname = '/' + parts.slice(0, parts[0]?.startsWith('@') ? 1 : 2).join('/') + '/videos';
  url.search = '';
  url.hash = '';
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const isJangheung = decodeURIComponent(parts[0] || '') === '@장흥마을이야기';
  const videos = videosFromVideosTab(await response.text()).filter(({ videoId }) =>
    !isJangheung || videoId !== 'IKjdzKzBNsk'
  );
  // This channel has recently published videos that are restricted in embeds.
  // Check its upload candidates before advertising one on the monitor wall.
  if (isJangheung) {
    const checks = await Promise.allSettled(videos.map(async ({ videoId }) => {
      const endpoint = new URL('https://www.youtube.com/oembed');
      endpoint.searchParams.set('url', 'https://www.youtube.com/watch?v=' + videoId);
      endpoint.searchParams.set('format', 'json');
      const result = await fetch(endpoint, { signal: AbortSignal.timeout(4000) });
      if (!result.ok) return false;
      const metadata = await result.json();
      return metadata.type === 'video' && typeof metadata.html === 'string';
    }));
    const firstPlayable = checks.findIndex(check => check.status === 'fulfilled' && check.value);
    if (firstPlayable >= 0) {
      const [latest, ...previous] = videos.slice(firstPlayable);
      return { ...latest, previous };
    }
  }
  const [latest, ...previous] = videos;
  return latest ? { ...latest, previous } : null;
}

let cachedUpdates;
let cacheExpires = 0;

export function registrationPageResponse(request, deletion = false) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  if (deletion) {
    return new Response(null, { status: 302, headers: { Location: '/register#delete-request' } });
  }
  return new Response(request.method === 'HEAD' ? null : registrationPage, {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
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
