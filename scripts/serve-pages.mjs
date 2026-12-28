import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { realpath } from 'node:fs/promises';
const root = resolve(process.cwd(),'out');
const port = Number(process.env.PORT || 3100);
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp4':'video/mp4','.vtt':'text/vtt; charset=utf-8','.json':'application/json','.srt':'text/plain; charset=utf-8','.wasm':'application/wasm','.onnx':'application/octet-stream','.woff2':'font/woff2','.txt':'text/plain; charset=utf-8'};
// 可选的本机对照预览。静态部署不含预览文件，目录不能位于静态导出目录内。
const study = process.env.WEARWISE_STUDY_DIR && await realpath(process.env.WEARWISE_STUDY_DIR);
const allowed = /^(?:(?:spring|summer|autumn|winter)-[12]|22-blazer|05-knit|15-faded|21-ankle|13-cardigan|27-quilted)\.jpg$/;
if (study && (study===root || study.startsWith(root+sep))) throw Error('请把对照素材存放在 out 之外');
createServer(async (req,res) => {
  try {
    if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405,{Allow:'GET, HEAD'}).end(); return; }
    const path = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    if (!path.startsWith('/wearwise/')) { res.writeHead(404).end('Not found'); return; }
    if (study && path.startsWith('/wearwise/study/')) {
      const name = path.slice('/wearwise/study/'.length);
      if (!allowed.test(name) || req.headers.host!=='127.0.0.1:'+port ||
          (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) {
        res.writeHead(403).end('Forbidden'); return;
      }
      const asset = await realpath(resolve(study,name));
      if (asset!==resolve(study,name)) { res.writeHead(403).end('Forbidden'); return; }
      const bytes = await readFile(asset);
      res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'}).end(bytes);
      return;
    }
    let file = resolve(root, '.' + path.slice('/wearwise'.length));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end('Forbidden'); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file,'index.html');
    // Chrome/Safari 拖动进度时会按区间读取。预览也应支持跳转，并避免把整段视频常驻内存。
    if (extname(file)==='.mp4') {
      const {size}=await stat(file);
      const range=req.headers.range;
      let start=0,end=size-1;
      if (range) {
        const parts=/^bytes=(\d*)-(\d*)$/.exec(range);
        if (parts && (parts[1] || parts[2])) {
          start=parts[1]?Number(parts[1]):Math.max(0,size-Number(parts[2]));
          if (parts[1] && parts[2]) end=Math.min(end,Number(parts[2]));
        } else start=size;
        if (start>end) { res.writeHead(416,{'Content-Range':'bytes */'+size}).end(); return; }
      }
      res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes',
        'Content-Length':end-start+1,...(range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})});
      if (req.method==='HEAD') res.end();
      else await pipeline(createReadStream(file,{start,end}),res);
      return;
    }
    let content = await readFile(file);
    if (study && extname(file)==='.html') {
      content=Buffer.from(content.toString().replace('<head>','<head><meta name="wearwise-study" content="local">'));
    }
    // 限速对比时模拟静态托管站的文本压缩，不改变视频 Range 和其他二进制资源。
    if (process.argv.includes('--gzip') && /\.(html|js|css|txt|json|svg)$/.test(file) &&
        /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      content = gzipSync(content);
      res.setHeader('Content-Encoding','gzip');
      res.setHeader('Vary','Accept-Encoding');
    }
    res.writeHead(200,{'Content-Type':mime[extname(file)] || 'application/octet-stream'}).end(content);
  } catch { if (!res.headersSent && !res.destroyed) res.writeHead(404).end('Not found'); }
}).listen(port,'127.0.0.1',()=>console.log(`Pages: http://127.0.0.1:${port}/wearwise/`));
