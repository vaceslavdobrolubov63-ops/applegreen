import { defineConfig } from 'vite';

// В режиме разработки запросы /api уходят на сервер (npm run server).
export default defineConfig({
  base: './',
  server: { proxy: { '/api': 'http://localhost:3000', '/uploads': 'http://localhost:3000' } },
});
