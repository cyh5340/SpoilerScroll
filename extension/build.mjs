import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';
await mkdir('dist', {recursive:true});
await cp('public', 'dist', {recursive:true});
await build({entryPoints:['src/background.ts','src/content.ts','src/popup.ts'],outdir:'dist',bundle:true,format:'iife',target:'chrome120',sourcemap:true});
// The model runtime: transformers.js with ONNX Runtime's CPU-only WASM build, bundled because extensions may not load
// remote code. "onnxruntime-web/webgpu" is swapped for the plain build, which needs a 14 MB runtime instead of 27 MB.
await build({entryPoints:['src/offscreen.ts'],outdir:'dist',bundle:true,format:'esm',target:'chrome120',sourcemap:true,
  alias:{'onnxruntime-web/webgpu':'onnxruntime-web'},logOverride:{'empty-import-meta':'silent'}});
await mkdir('dist/ort',{recursive:true});
for(const file of ['ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])await cp(`node_modules/onnxruntime-web/dist/${file}`,`dist/ort/${file}`);
await build({entryPoints:['src/policy.ts','src/match.ts','src/semantic.ts'],outdir:'dist',outExtension:{'.js':'.mjs'},bundle:true,format:'esm',platform:'node'});
console.log('Load extension/dist as an unpacked extension.');
