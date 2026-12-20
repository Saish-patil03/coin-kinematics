import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/coin-kinematics/' : '/',
  plugins: [react()],
  worker: {
    format: 'iife',
  },
});
