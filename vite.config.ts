import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/coin-kinematics/',
  plugins: [react()],
  worker: {
    format: 'iife',
  },
});
