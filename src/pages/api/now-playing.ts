import type { APIRoute } from 'astro';

import {
  adaptNowPlaying,
  getNowPlaying,
  type NowPlaying,
} from '../../lib/spotify';

export const GET: APIRoute = async () => {
  let result: Record<string, boolean> | NowPlaying;

  try {
    const response = await getNowPlaying();

    if (!response.ok) {
      throw new Error(
        `Spotify now playing request failed (${response.status}): ${await response.text()}`,
      );
    }

    // 204 means nothing is playing
    result =
      response.status === 204
        ? { isPlaying: false }
        : adaptNowPlaying(await response.json());
  } catch (error) {
    console.error(error);
    return Response.json(
      { isPlaying: false, error: 'Failed to fetch from Spotify' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  return new Response(JSON.stringify(result), {
    headers: {
      'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=30',
    },
  });
};

export const prerender = false;
