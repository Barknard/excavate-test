import {defineConfig} from 'vite';
export default defineConfig({
  base:'./',
  publicDir:false,
  build:{
    target:'es2022',
    rollupOptions:{
      external:['three'],
      output:{entryFileNames:'src/main.js',chunkFileNames:'assets/[name]-[hash].js'}
    }
  }
});
