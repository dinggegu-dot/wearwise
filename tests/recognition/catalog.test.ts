import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEMO_CATALOG } from '@/modules/demo';
import { clipTensor, colorHint, inferColor, localCandidate, rankLabels } from '@/modules/recognition/local-clip';

import { editorial,holdout } from '../fixtures/men-catalog';

describe.skipIf(!process.env.WEARWISE_CLIP_EVAL)('本机 CLIP 图文匹配实测', () => {
  it('白底示例与可选的店铺实拍逐件推理，拒识单列', async () => {
    const sharp = (await import('sharp')).default;
    const ort = await import('onnxruntime-web');
    ort.env.wasm.numThreads = 1;
    const root = 'public/models/clip';
    const labels = JSON.parse(await readFile(join(root,'labels-v1.json'),'utf8'));
    const palette = JSON.parse(await readFile(join(root,'colors-v1.json'),'utf8'));
    const session = await ort.InferenceSession.create(await readFile(join(root,'vision-q8.onnx')), { executionProviders:['wasm'] });
    const cases = DEMO_CATALOG.map(item=>({
      id:item.slug, path:join('public/demo/catalog',item.assetPath), expected:String(item.category), source:'wardrobe'
    }));
    const dir = process.env.WEARWISE_CATALOG_DIR;
    if (dir) for (const [id,expected] of Object.entries(editorial)) cases.push({
      id, path:join(dir,'polo-'+id+'.jpg'), expected, source:expected==='reject'?'control':'catalog'
    });
    const unseen = process.env.WEARWISE_HOLDOUT_DIR;
    if (unseen) for (const [id,expected] of Object.entries(holdout)) cases.push({
      id, path:join(unseen,id+'.jpg'), expected, source:expected==='reject'?'held-control':'held-catalog'
    });
    try {
      const results = [];
      for (const {path, ...sample} of cases) {
        const bytes = await sharp(path).resize(224,224,{fit:'contain',background:'white'}).ensureAlpha().raw().toBuffer();
        const rgba = new Uint8ClampedArray(bytes);
        const input = new ort.Tensor('float32',clipTensor(rgba),[1,3,224,224]);
        const start = performance.now();
        const out = await session.run({pixel_values:input}).finally(()=>input.dispose());
        const embedding = out.image_embeds.data as Float32Array;
        const ranked = rankLabels(embedding,labels);
        const color = inferColor(rgba,colorHint(embedding,ranked[0],palette));
        Object.values(out).forEach(t=>t.dispose());
        const candidate = ranked[0].category==='reject' || ranked[0].score<.18 ? null : localCandidate(ranked,color);
        const category = candidate?.category ?? 'reject';
        const hit = category === sample.expected;
        results.push({...sample,hit,category,top:ranked[0].name,color,score:ranked[0].score.toFixed(3),
          alternatives:ranked.slice(1,3).map(r=>r.name).join(' '),ms:Math.round(performance.now()-start)});
      }
      console.table(results);
      const eligible = results.filter(r=>r.source==='wardrobe');
      expect(eligible.filter(r=>r.hit)).toHaveLength(12);
      for (const source of ['catalog','control','held-catalog','held-control']) {
        const samples = results.filter(r=>r.source===source);
        if (samples.length) console.info(source,samples.filter(r=>r.hit).length,'/',samples.length);
      }
    } finally { await session.release(); }
  }, 120_000);
});
