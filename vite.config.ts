import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({mode})=>{
  const serverEnv=loadEnv(mode,path.resolve(import.meta.dirname,'server'),'');
  const target=process.env.BACKEND_URL || serverEnv.BACKEND_URL || 'http://127.0.0.1:'+(process.env.PORT || serverEnv.PORT || '5001');
  return {
    plugins:[react(),tailwindcss()],
    resolve:{alias:{'@':path.resolve(import.meta.dirname,'src')}},
    build:{
      rollupOptions:{
        output:{
          manualChunks(id){
            if(id.includes('node_modules/react') || id.includes('node_modules/react-dom')) return 'vendor-react';
            if(id.includes('node_modules/lucide-react')) return 'vendor-icons';
            if(id.includes('node_modules/docx') || id.includes('node_modules/pizzip') || id.includes('node_modules/jszip') || id.includes('node_modules/@xmldom')) return 'vendor-docx';
          },
        },
      },
    },
    server:{
      port:3000,host:'0.0.0.0',
      headers:{'Referrer-Policy':'strict-origin-when-cross-origin','Cross-Origin-Opener-Policy':'same-origin-allow-popups'},
      fs:{deny:['.env','.env.*','*.{crt,pem}','**/.git/**','**/.local/**','**/server/**','**/backups/**']},
      proxy:{'/api':{target,changeOrigin:true},'/uploads':{target,changeOrigin:true}},
      hmr:process.env.DISABLE_HMR!=='true',
      watch:process.env.DISABLE_HMR==='true'?null:{ignored:['**/backups/**','**/server/uploads/**','**/.local/**','**/dist/**']},
    },
  };
});
