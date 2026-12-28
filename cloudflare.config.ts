import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'isle',
    compatibilityDate: '2026-12-17',
    domains: ['laymonage.com'],
    // Serve the PR previews deployed by CI on workers.dev
    previewUrls: true,
    assets: {
      // Internal links have no trailing slash, so serve pages without one
      htmlHandling: 'drop-trailing-slash',
    },
    // Honour the Cache-Control header of /api/now-playing
    cache: { enabled: true },
    env: {
      SPOTIFY_CLIENT_ID: bindings.secret(),
      SPOTIFY_CLIENT_SECRET: bindings.secret(),
      SPOTIFY_REFRESH_TOKEN: bindings.secret(),
    },
    observability: { enabled: true },
  },
});
