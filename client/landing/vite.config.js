import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` shows the landing page on its own (index.html); `npm run build` makes the script and
// the styles the app's page loads, under names that stay the same.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../landing-react',
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: 'src/embed.jsx',
      output: {
        entryFileNames: 'landing-react.js',
        assetFileNames: 'landing-react[extname]'
      }
    }
  }
});
