import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import {createHash} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import {join,relative} from 'node:path';

function sceneRevision(root='public/data') {
  const hash=createHash('sha256');
  function walk(dir:string){
    for(const entry of readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
      const path=join(dir,entry.name);
      if(entry.isDirectory())walk(path);
      else if(entry.isFile())hash.update(relative(root,path).replaceAll('\\','/')+'\0').update(readFileSync(path));
    }
  }
  walk(root);return hash.digest('hex').slice(0,16);
}
export default defineConfig(({command})=>({
  base: process.env.VITE_BASE ?? './',
  define:{'import.meta.env.VITE_SCENE_REVISION':JSON.stringify(command==='build'?sceneRevision():'')},
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          r3f: ['@react-three/fiber', '@react-three/drei'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
  },
}));
