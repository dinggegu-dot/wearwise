import { z } from 'zod';
import { downloadWeights, ModelDownloadError, type ReportProgress } from '@/modules/media/model-download';
import { sharedModel } from '@/modules/media/model-session';
import { warmthSchema, categorySchema, type Category, type Garment } from '@/modules/wardrobe';
import { recognitionCandidateSchema, type RecognitionCandidate } from './index';

export type LocalSuggestion = { name:string; category:Category; warmth:Garment['warmth'] };
export type AssistedCandidate = RecognitionCandidate & { suggestions?:LocalSuggestion[] };
const edge = 224;
const modelRoot = (process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages' ? '/wearwise' : '') + '/models/clip/';
const expected = '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299';
const vectorSchema = z.array(z.number().int().min(-32767).max(32767)).length(512);
const colorsSchema = z.array(z.object({
  name:z.string().min(1).max(24), item:z.enum(['shirt','sweater','jacket','coat','pants','shoes','clothing']),
  vector:vectorSchema
}).strict()).max(120);
type Palette = z.infer<typeof colorsSchema>;
const labelsSchema = z.array(z.object({
  name:z.string().min(1).max(30), category:z.union([categorySchema,z.literal('reject')]), warmth:warmthSchema,
  vector:vectorSchema
}).strict()).min(5).max(100);
type Label = z.infer<typeof labelsSchema>[number];

async function prepareRuntime(signal: AbortSignal, report: ReportProgress) {
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  const requests = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const [metadata, palette] = await Promise.all(['labels-v1.json', 'colors-v1.json'].map(async name => {
    const response = await fetch(modelRoot + name, {
      cache:'force-cache', credentials:'omit', mode:'same-origin', redirect:'error', signal:requests
    });
    if (!response.ok) throw new Error('本机识别词表暂不可用。');
    return response.json() as Promise<unknown>;
  }));
  const labels = labelsSchema.parse(metadata);
  const colors = colorsSchema.parse(palette);
  const model = await downloadWeights({ url:modelRoot+'vision-q8.onnx', size:89117001, sha256:expected }, signal, report);
  signal.throwIfAborted();
  const session = await ort.InferenceSession.create(model,{executionProviders:['wasm']});
  return {ort,session,labels,colors};
}
const runtime = sharedModel(prepareRuntime, value => value.session.release());


// CLIP 预处理与模型公布的 RGB 均值和标准差一致。白底等比缩放，保留裤脚、领口等边缘线索。
export function clipTensor(rgba:Uint8ClampedArray) {
  if (rgba.length !== edge*edge*4) throw new Error('模型输入应为 224 × 224 的图像。');
  const x = new Float32Array(edge*edge*3);
  const mean = [0.48145466,0.4578275,0.40821073], sd = [0.26862954,0.26130258,0.27577711];
  for (let i=0;i<edge*edge;i++) for (let c=0;c<3;c++)
    x[c*edge*edge+i] = (rgba[i*4+c]/255-mean[c])/sd[c];
  return x;
}
export function rankLabels(embedding:Float32Array,labels:Label[]) {
  const norm=Math.hypot(...embedding);
  if (embedding.length!==512 || !norm || !Number.isFinite(norm)) throw new Error('未能读取衣物特征。');
  return labels.map(({name,category,warmth,vector}) => {
    const scale=norm*Math.hypot(...vector);
    if (vector.length!==512 || !Number.isFinite(scale) || !scale) throw new Error('款式词向量数据异常。');
    const score=vector.reduce((dot,v,i)=>dot+v*embedding[i],0)/scale;
    return {name,category,warmth,score};
  }).sort((a,b)=>b.score-a.score);
}

function colorName(r:number,g:number,b:number) {
  const hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo;
  const value=(hi+lo)/2;
  if (hi<50 && d<12 && b<=r+5) return '黑色';
  if (d<9 || d<hi*.043) return value<49?'黑色':value<93?'深灰色':value<142?'灰色':value<203?'浅灰色':'白色';
  if (r>b && g>=b && value>168 && d<49) return value>216?'米白色':'燕麦色';
  const hue=(((hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d)*60)%360+360)%360;
  if (hue<13 || hue>=345) return value>152?'粉色':value<84?'酒红色':'红色';
  if (hue<50) return value<70?'深棕色':value<127?'棕色':d<93?'卡其色':'橙色';
  if (hue<73) return '黄色';
  if (hue<173) return value<88?'深绿色':'绿色';
  if (hue<253) return value<74?'藏青色':value>127?'浅蓝色':'蓝色';
  return hue<307?'紫色':'粉色';
}

type ColorHint={name:string;score:number;margin:number};
export function colorHint(embedding:Float32Array,best:Pick<Label,'category'|'name'>,palette:Palette):ColorHint|undefined {
  const item=best.category==='shoes'?'shoes':best.category==='bottom'?'pants':
    best.category==='outerwear'?(/大衣|风衣/.test(best.name)?'coat':'jacket'):
    best.category==='top'?(/毛衣|针织|卫衣/.test(best.name)?'sweater':'shirt'):'clothing';
  const norm=Math.hypot(...embedding);
  const matches=palette.filter(c=>c.item===item).map(({name,vector})=>({
    name, score:vector.reduce((sum,x,i)=>sum+x*embedding[i],0)/(norm*Math.hypot(...vector))
  })).sort((a,b)=>b.score-a.score);
  if (matches.length<2 || !Number.isFinite(matches[0].score)) return;
  return {...matches[0],margin:matches[0].score-matches[1].score};
}

export function inferColor(rgba:Uint8ClampedArray, hint?:ColorHint) {
  // JPEG 白底常见 230～247 的微灰噪点，按纯白过滤会把深色衣物也识别成白色。
  // 同时保留一份浅色分布，浅色主体没有足量深色像素时再使用。
  const foreground = new Map<string,number>();
  const pale = new Map<string,number>();
  let total = 0, light = 0, warmHighlight = 0, dark = 0, brightNeutral = 0;
  let darkest=255, brightest=0;
  for (let i=0;i<rgba.length;i+=4) {
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    const min = Math.min(r,g,b);
    if (rgba[i+3]<160 || min>248) continue;
    const name=colorName(r,g,b);
    if (min>202 && Math.max(r,g,b)-min<22) {
      light++;
      pale.set(name,(pale.get(name)??0)+1);
      continue;
    }
    if (g>=157 && r>=g && g>=b && r-b<52) warmHighlight++;
    darkest=Math.min(darkest,g);
    brightest=Math.max(brightest,g);
    if (g<90) dark++;
    if (min>159 && Math.max(r,g,b)-min<22) brightNeutral++;
    foreground.set(name,(foreground.get(name)??0)+1);
    total++;
  }
  const pixels = rgba.length/4;
  if (total+light<pixels*.01) return '不确定';
  if (total<pixels*.065 && light>total*4 && (!total || (dark<total*.35 && brightNeutral>total*.35))) return (pale.get('米白色')??0) > light*.16 ? '米白色' : '白色';
  const first=[...foreground.entries()].sort((a,b)=>b[1]-a[1])[0];
  if (!first || first[1]/total<.26) return '不确定';
  // 浅灰白底与白衣混在一起时，不能只统计衣物阴影。深色衣物和浅灰裤仍有足够的中暗色阶。
  if (first[0]==='浅灰色' && brightest-darkest>18 && light>total*2 && brightNeutral>total*.5 && dark<total*.1) return '白色';
  // 暖灯下，大块阴影可能把白衬衫判成棕色。必须同时有浅暖高光和图文证据才校正。
  // 反之，深红皮革有明确的棕色语义时才归为棕色。色块鲜艳、证据不足时保留像素判断。
  if (hint && hint.score>=.24 && hint.margin>=.002) {
    if (hint.name==='white' && ['棕色','卡其色','燕麦色'].includes(first[0]) &&
        warmHighlight/total>.18 && dark/total<.25) return '白色';
    if (hint.name==='brown' && ['红色','酒红色'].includes(first[0]) && dark/total>.32) return '棕色';
  }
  return first[0];
}
class UnrecognizedGarment extends Error {}
export function localCandidate(ranked:ReturnType<typeof rankLabels>,color:string):AssistedCandidate {
  const best = ranked[0];
  if (!best || !Number.isFinite(best.score) || best.category==='reject' || best.score<.18)
    throw new UnrecognizedGarment('无法可靠地辨认单件衣物，请换一张主体清晰的照片，或手动填写。');
  const suggestions:LocalSuggestion[]=[];
  for (const p of ranked) {
    if (p.category==='reject' || best.score - p.score>.04 || suggestions.length===3 || suggestions.some(s=>s.name===p.name)) continue;
    suggestions.push({category:p.category,name:p.name,warmth:p.warmth});
  }
  const second=ranked.find(p=>p.name!==best.name);
  const close = second && best.score-second.score<.018;
  const warnings = [
    close ? '多个款式外观接近，请在候选中选择，或手动修改。' : '款式按图片与服饰文字的相似度匹配，请核对。',
    '颜色结合白底图和图文匹配估计，可能受光照和花纹影响。厚薄按款式估计，材质和版型请自行确认。'
  ];
  const fields=recognitionCandidateSchema.parse({
    name:(color==='不确定'?'':color)+best.name, category:best.category,color,warmth:best.warmth,
    fit:'不确定', material:'不确定', description:'', styleTags:[], warnings
  });
  return { ...fields, candidateId:crypto.randomUUID(), suggestions };
}

export async function recognizeOnDevice(blob:Blob, signal:AbortSignal, onProgress?: ReportProgress):Promise<AssistedCandidate> {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(blob);
  let rgba:Uint8ClampedArray;
  try {
    const canvas=document.createElement('canvas');
    canvas.width=edge; canvas.height=edge;
    const ctx=canvas.getContext('2d');
    if(!ctx) throw new Error('此设备不能读取照片，可手动填写。');
    ctx.fillStyle='white';ctx.fillRect(0,0,edge,edge);ctx.imageSmoothingQuality='high';
    const scale = edge/Math.max(bitmap.width,bitmap.height);
    const w=bitmap.width*scale,h=bitmap.height*scale;
    ctx.drawImage(bitmap,(edge-w)/2,(edge-h)/2,w,h);
    rgba=ctx.getImageData(0,0,edge,edge).data;
  } finally { bitmap.close(); }
  signal.throwIfAborted();
  return runtime.run(signal, onProgress, async ({ort,session,labels,colors}) => {
    const input = new ort.Tensor('float32',clipTensor(rgba),[1,3,edge,edge]);
    const output = await session.run({pixel_values:input}).finally(()=>input.dispose());
    try {
      signal.throwIfAborted();
      const embedding=output.image_embeds.data as Float32Array;
      const ranked=rankLabels(embedding,labels);
      return localCandidate(ranked,inferColor(rgba,colorHint(embedding,ranked[0],colors)));
    } finally { for (const tensor of Object.values(output)) tensor.dispose(); }
  }).catch(error => {
    signal.throwIfAborted();
    if (error instanceof ModelDownloadError) throw new Error(error.message + '白底已保留，可先手动填写。');
    if (error instanceof UnrecognizedGarment) throw error;
    throw new Error('本机识别失败，请检查网络或设备内存。仍可手动填写。');
  });
}
