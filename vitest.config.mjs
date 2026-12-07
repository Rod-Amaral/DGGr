import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __DGGR_YOUTUBE_CHAT__: 'false' },
  test: {
    environment: 'node',
    testTimeout: 15000,
    projects: [
      { extends: true, test: { name: 'default', include: ['test/**/*.test.ts'] } },
      {
        extends: true,
        define: { __DGGR_YOUTUBE_CHAT__: 'true' },
        test: { name: 'source-youtube', include: ['test/external-chats.test.ts'] },
      },
    ],
  },
});
