import { defineConfig } from 'tsup';

// Production build of the API: one ESM bundle in dist/server.js (npm run build, npm start).
export default defineConfig({
  entry: ['src/server.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  clean: true,
  // @labahub/shared is TypeScript source inside this repo, so it is compiled into the bundle;
  // every other package stays in node_modules.
  noExternal: ['@labahub/shared'],
});
