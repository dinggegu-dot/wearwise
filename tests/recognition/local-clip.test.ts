import { afterEach, expect, it, vi } from 'vitest';
import { clipTensor, inferColor, localCandidate, rankLabels, recognizeOnDevice } from '@/modules/recognition/local-clip';
import { callByokGarment } from '@/shared/infrastructure/byok-openrouter';

afterEach(()=>vi.unstubAllGlobals());
const vector=(index:number)=>Array.from({length:512},(_,n)=>n===index?32767:0);

it('归一化与 CLIP 通道顺序正确，拒绝尺寸错误、零向量和损坏的词表',()=>{
  const pixels = new Uint8ClampedArray(224*224*4);
  pixels.set([255,128,0,255],0);
  const x=clipTensor(pixels);
  expect(x[0]).toBeCloseTo((1-.48145466)/.26862954,5);
  expect(x[224*224]).toBeCloseTo((128/255-.4578275)/.26130258,5);
  expect(x[2*224*224]).toBeCloseTo(-.40821073/.27577711,5);
  expect(()=>clipTensor(new Uint8ClampedArray(3))).toThrow();
  expect(()=>rankLabels(new Float32Array(512),[])).toThrow();
  expect(()=>rankLabels(new Float32Array(vector(1)),[{vector:vector(999),name:'损坏',category:'top',warmth:'medium'}])).toThrow();
});

it('给出相似款式，不重复同名候选。拒绝非衣物及低相似度，不臆造材质、版型',()=>{
  const unit=new Float32Array(vector(1));
  const ranked=rankLabels(unit,[
    {vector:vector(0),name:'手表',category:'reject',warmth:'unknown'},
    {vector:vector(1),name:'针织衫',category:'top',warmth:'medium'}
  ]);
  const first=ranked[0];
  const result=localCandidate([first,first,{...first,name:'开衫',score:.98}],'不确定');
  expect(result.suggestions?.map(g=>g.name)).toEqual(['针织衫','开衫']);
  expect(result).toMatchObject({name:'针织衫',material:'不确定',fit:'不确定'});
  expect(()=>localCandidate([{...first,score:.05}],'白色')).toThrow();
  expect(()=>localCandidate([{...first,score:Number.NaN}],'白色')).toThrow();
  expect(()=>localCandidate([{...first,category:'reject'}],'白色')).toThrow();
});

it('透明边和 JPEG 微灰底不抢占单品主色，空白图不猜色',()=>{
  const pixels = new Uint8ClampedArray(400);
  expect(inferColor(pixels)).toBe('不确定');
  for(let i=0;i<100;i++) pixels.set(i<25?[24,38,76,255]:[236,235,237,255],4*i);
  expect(inferColor(pixels)).toBe('藏青色');
  for(let i=0;i<100;i++) pixels.set(i<5?[24,38,76,255]:[236,235,237,255],4*i);
  expect(inferColor(pixels)).toBe('藏青色');
  for(let i=0;i<100;i++) pixels.set(i<20?[183,183,183,255]:[236,236,236,255],4*i);
  expect(inferColor(pixels)).toBe('浅灰色');
});

it('暖灯下的浅色高光需有图文证据才能翻转棕色判断，不漂白深棕皮鞋',()=>{
  const pixels = new Uint8ClampedArray(400);
  for (let i=0;i<100;i++) pixels.set(i<64?[129,112,99,255]:[207,186,171,255],i*4);
  const white={name:'white',score:.3,margin:.004};
  expect(inferColor(pixels)).toBe('棕色');
  expect(inferColor(pixels,{...white,margin:.001})).toBe('棕色');
  expect(inferColor(pixels,white)).toBe('白色');
  for (let i=0;i<100;i++) pixels.set([92,54,50,255],i*4);
  expect(inferColor(pixels,white)).toBe('酒红色');
  expect(inferColor(pixels,{...white,name:'brown'})).toBe('棕色');
});

it('取消后不解码图片也不请求模型',async()=>{
  const fetch=vi.fn();
  vi.stubGlobal('fetch',fetch);
  await expect(recognizeOnDevice(new Blob(),AbortSignal.abort())).rejects.toMatchObject({name:'AbortError'});
  expect(fetch).not.toHaveBeenCalled();
});

it('自带密钥仅提交已确认白底图，拒绝设置变化和越权响应字段',async()=>{
  const config={apiKey:'test-session-only',model:'vision-test'};
  let key=config.apiKey;
  vi.stubGlobal('window',{sessionStorage:{getItem:(k:string)=>k.endsWith('-key')?key:config.model}});
  vi.stubGlobal('FileReader',class {
    onload?:()=>void; result='data:image/jpeg;base64,ZmFrZQ==';
    readAsDataURL(){ this.onload?.(); }
  });
  const photo=new File(['fake'],'private-name.jpeg',{type:'image/jpeg'});
  const candidate={name:'西装',category:'outerwear',color:'藏青',warmth:'medium',styleTags:[],warnings:[]};
  const reply=(data:unknown)=>Response.json({choices:[{message:{content:JSON.stringify(data)}}]});
  const fetch=vi.fn().mockResolvedValueOnce(reply(candidate)).mockResolvedValueOnce(reply({...candidate,id:'fake'}));
  vi.stubGlobal('fetch',fetch);
  const signal=new AbortController().signal;
  expect(await callByokGarment(photo,config,signal)).toMatchObject(candidate);
  const [url,options]=fetch.mock.calls[0];
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
  expect(options).toMatchObject({method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
  expect(options.body).not.toMatch(/private-name|test-session-only|garmentId|wearEntries/);
  expect(JSON.parse(options.body).messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg/);
  await expect(callByokGarment(photo,config,signal)).rejects.toThrow(/可靠识别/);
  key='';
  await expect(callByokGarment(photo,config,signal)).rejects.toThrow(/设置已改变/);
  expect(fetch).toHaveBeenCalledTimes(2);
});
