import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.SERVER_URL || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the same build works inside Electron and Capacitor.
  base: './',
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': target,
      '/socket.io': { target, ws: true },
    },
  },
});
