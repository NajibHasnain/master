import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { TtlCache } from '../utils/cache.js';
import { formatDuration } from '../utils/duration.js';

const YOUTUBE_API_BASE_URL = 'https://youtube.googleapis.com/youtube/v3';
const SEARCH_RESULTS_PER_PAGE = 12;

const searchCache = new TtlCache({ ttlMs: config.searchCacheTtlMs });

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { signal: controller.signal });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new ApiError(504, 'UPSTREAM_TIMEOUT', 'YouTube API did not respond in time.');
    }
    throw new ApiError(502, 'UPSTREAM_UNREACHABLE', 'Could not reach the YouTube API.');
  } finally {
    clearTimeout(timer);
  }
}

// Translates YouTube Data API error payloads into ApiError instances with
// client-safe messages. Upstream error detail is logged, never forwarded.
function translateYoutubeError(status, body) {
  const reason = body?.error?.errors?.[0]?.reason;

  if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
    return new ApiError(503, 'QUOTA_EXCEEDED', 'Search is temporarily unavailable due to API quota limits. Please try again later.');
  }

  if (reason === 'keyInvalid' || reason === 'badRequest' || status === 400 || status === 403) {
    return new ApiError(500, 'UPSTREAM_CONFIG_ERROR', 'Search service is misconfigured. Please contact support.');
  }

  return new ApiError(502, 'UPSTREAM_ERROR', 'YouTube API returned an unexpected error.');
}

async function fetchVideoDetails(videoIds, timeoutMs) {
  if (videoIds.length === 0) return {};

  const params = new URLSearchParams({
    part: 'contentDetails,statistics',
    id: videoIds.join(','),
    key: config.youtubeApiKey,
  });

  const response = await fetchWithTimeout(`${YOUTUBE_API_BASE_URL}/videos?${params}`, timeoutMs);
  if (!response.ok) {
    // Details are an enhancement, not the primary result — degrade gracefully.
    return {};
  }

  const data = await response.json();
  const detailsByVideoId = {};

  for (const item of data.items ?? []) {
    detailsByVideoId[item.id] = {
      duration: formatDuration(item.contentDetails?.duration),
      viewCount: item.statistics?.viewCount ? Number(item.statistics.viewCount) : null,
    };
  }

  return detailsByVideoId;
}

export async function searchVideos(prompt, pageToken) {
  const cacheKey = `${prompt.toLowerCase()}::${pageToken || ''}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const searchParams = new URLSearchParams({
    part: 'snippet',
    maxResults: String(SEARCH_RESULTS_PER_PAGE),
    q: prompt,
    type: 'video',
    safeSearch: 'moderate',
    key: config.youtubeApiKey,
  });
  if (pageToken) searchParams.set('pageToken', pageToken);

  const searchResponse = await fetchWithTimeout(
    `${YOUTUBE_API_BASE_URL}/search?${searchParams}`,
    config.youtubeRequestTimeoutMs,
  );

  if (!searchResponse.ok) {
    const errorBody = await searchResponse.json().catch(() => null);
    console.error('YouTube search API error:', searchResponse.status, errorBody);
    throw translateYoutubeError(searchResponse.status, errorBody);
  }

  const searchData = await searchResponse.json();
  const videoIds = searchData.items.map((item) => item.id.videoId);
  const detailsByVideoId = await fetchVideoDetails(videoIds, config.youtubeRequestTimeoutMs);

  const results = searchData.items.map((item) => ({
    videoId: item.id.videoId,
    title: item.snippet.title,
    description: item.snippet.description,
    thumbnail: item.snippet.thumbnails.medium?.url ?? item.snippet.thumbnails.default?.url,
    channelTitle: item.snippet.channelTitle,
    publishedAt: item.snippet.publishedAt,
    duration: detailsByVideoId[item.id.videoId]?.duration ?? null,
    viewCount: detailsByVideoId[item.id.videoId]?.viewCount ?? null,
  }));

  const payload = { results, nextPageToken: searchData.nextPageToken ?? null };
  searchCache.set(cacheKey, payload);

  return payload;
}
