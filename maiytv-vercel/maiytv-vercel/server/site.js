import { channels, registrationPage } from './content.js';

const ageUnits = {
  second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000,
  week: 604_800_000, month: 2_629_746_000, year: 31_556_952_000,
  '초': 1000, '분': 60_000, '시간': 3_600_000, '일': 86_400_000,
  '주': 604_800_000, '개월': 2_629_746_000, '년': 31_556_952_000,
};

function videoAge(text) {
  const english = text.match(/(\d+|a|an|one)\s+(second|minute|hour|day|week|month|year)s?\s+ago\b/i);
  const korean = text.match(/(\d+)\s*(초|분|시간|일|주|개월|년)\s*전/);
  const match = english || korean;
  if (!match) return Infinity;
  return (Number(match[1]) || 1) * ageUnits[match[2].toLowerCase()];
}

function videosFromTab(html, tabName) {
  const json = html.match(/var ytInitialData\s*=\s*([\s\S]*?);\s*<\/script>/)?.[1];
  if (!json) return [];
  const data = JSON.parse(json);
  const tabs = data.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const tab = tabs?.find(({ tabRenderer }) =>
    tabRenderer?.selected &&
    tabRenderer.endpoint?.commandMetadata?.webCommandMetadata?.url?.endsWith('/' + tabName)
  )?.tabRenderer;
  const videos = [];
  for (const item of tab?.content?.richGridRenderer?.contents ?? []) {
    const content = item.richItemRenderer?.content;
    const lockup = content?.lockupViewModel;
    const renderer = content?.videoRenderer;
    const videoId = lockup?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' ? lockup.contentId : renderer?.videoId;
    const metadata = lockup?.metadata?.lockupMetadataViewModel;
    const title = metadata?.title?.content ??
      renderer?.title?.runs?.map(run => run.text).join('') ?? renderer?.title?.simpleText;
    if (!videoId || !/^[\w-]{11}$/.test(videoId) || !title) continue;

    const timeText = [
      ...(metadata?.metadata?.contentMetadataViewModel?.metadataRows ?? [])
        .flatMap(row => (row.metadataParts ?? []).map(part => part.accessibilityLabel || part.text?.content || '').filter(Boolean)),
      renderer?.publishedTimeText?.simpleText,
      renderer?.publishedTimeText?.runs?.map(run => run.text).join(''),
    ].filter(Boolean).join(' ');
    const badges = JSON.stringify([
      lockup?.contentImage?.thumbnailViewModel?.overlays?.filter(overlay => overlay.thumbnailOverlayBadgeViewModel),
      renderer?.badges, renderer?.thumbnailOverlays,
    ]);
    const live = /(?:STYLE|BADGE)_LIVE(?:_NOW)?\b|"style":"LIVE"|\bwatching now\b|현재 시청 중|실시간 시청 중/i.test(badges + ' ' + timeText);
    const upcoming = Boolean(renderer?.upcomingEventData) ||
      /(?:STYLE|BADGE)_(?:UPCOMING|PREMIERE)\b|"style":"UPCOMING"|\bupcoming\b|\bscheduled for\b|\bpremieres?\s+(?:on|in|at)\b|예정|최초 공개 시간/i.test(badges + ' ' + timeText);
    if (upcoming && !live) continue;
    const age = videoAge(timeText);
    // Streams without a live marker or publication time could still be upcoming.
    if (tabName === 'streams' && !live && !Number.isFinite(age)) continue;
    videos.push({ videoId, title, live, age });
    if (videos.length === 9) break;
  }
  return videos;
}

async function fetchChannelTab(channel, tabName) {
  const url = new URL(channel.url);
  const parts = url.pathname.split('/').filter(Boolean);
  url.pathname = '/' + parts.slice(0, parts[0]?.startsWith('@') ? 1 : 2).join('/') + '/' + tabName;
  url.hash = '';
  for (const locale of ['?hl=en&gl=US', '']) {
    url.search = locale;
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(6000),
      });
      const videos = response.ok ? videosFromTab(await response.text(), tabName) : [];
      if (videos.length || !locale) return videos;
    } catch {
      if (!locale) return [];
    }
  }
  return [];
}

async function fetchLatest(channel) {
  const results = await Promise.allSettled(['videos', 'streams'].map(tab => fetchChannelTab(channel, tab)));
  const videos = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  videos.sort((a, b) => Number(b.live) - Number(a.live) || a.age - b.age);
  const unique = new Map();
  for (const { videoId, title, live } of videos) {
    if (!unique.has(videoId)) unique.set(videoId, { videoId, title, live });
  }
  const [latest, ...previous] = [...unique.values()].slice(0, 9);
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
    const maxAge = Object.keys(cachedUpdates).length === channels.length ? 300 : 120;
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
