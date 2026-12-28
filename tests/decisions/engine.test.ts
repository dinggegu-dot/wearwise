import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { requestAIRecommendation } from '@/modules/recommendation/ai-client';
import { objectiveAnalysis } from '@/modules/inspiration/summaries';
import { POST } from '@/app/api/recommendation/route';
import { GET } from '@/app/api/capabilities/route';
import { testGarment } from '../fixtures/recommendation';
import { DEMO_CATALOG } from '@/modules/demo';
import { recommendLocally } from '@/modules/recommendation/local-smart-engine';
import { combinationKey, emptySelection, planChoices } from '@/modules/recommendation/choices';
import type { Garment } from '@/modules/wardrobe';

const top = testGarment('top', { name: '白色棉质衬衫' });
const bottom = testGarment('bottom', { name: '深灰直筒西裤', category: 'bottom', color: '深灰色' });
const white = testGarment('white', { name: '低帮小白鞋', category: 'shoes' });
const black = testGarment('black', { name: '黑色马衔扣乐福鞋', category: 'shoes', color: '黑色' });
const wardrobe = [top, bottom, white, black];
const conditions = (text: string) => ({ preference: { text, imageIds: [] }, selection: { ...emptySelection(), keep: ['top'] } });
const send = (payload: unknown) => POST(new Request('http://localhost/api/recommendation', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
}));
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('明确约束、场景与换搭', () => {
  it.each(['不想穿小白鞋','不穿小白鞋去公司','不穿小白鞋想穿白衬衫','不穿小白鞋','不要小白鞋','别穿白鞋','排除低帮小白鞋','不想要白色鞋'])('%s 只排除对应鞋，不影响白衬衫', text => {
    expect(recommendLocally({ wardrobe, conditions: conditions('上班，' + text) }).garmentIds).toEqual(['top','bottom','black']);
  });
  it('单独传的参考图色调不能改变排除条件', () => {
    const c = { ...conditions('上班，不穿小白鞋'), referenceTones:['白色'] };
    expect(() => recommendLocally({wardrobe:wardrobe.slice(0,3),conditions:c})).toThrow(/鞋履/);
    expect(recommendLocally({wardrobe,conditions:c}).garmentIds).toContain('black');
  });
  it('在 100 种单品 ID 排列下，明确排除优先于记忆和评分', () => {
    for (let i = 0; i < 100; i++) {
      const clothes = DEMO_CATALOG.map(g => testGarment(crypto.randomUUID(), {
        name:g.name, category:g.category, color:g.color, warmth:g.warmth, fit:g.fit, material:g.material,
        styleTags:[...g.styleTags], sceneTags:[...g.sceneTags], description:g.description
      }));
      const r = recommendLocally({ wardrobe: clothes, conditions: {
        memory: ['我最喜欢小白鞋，每天想穿白色'], scene: { selected:'上班', custom:'汇报后去咖啡馆' },
        preference:{ text:'今天不想穿小白鞋', imageIds:[] }
      } });
      expect(r.garmentIds).not.toContain(clothes.find(g => g.name.includes('小白鞋'))!.id);
      expect(r.reason).not.toMatch(/约会|学习/);
    }
  });
  it('保留明确的固定要求，拒绝同名、跨品类冲突、过期固定与无鞋', () => {
    expect(() => recommendLocally({ wardrobe: wardrobe.slice(0,3), conditions: conditions('不要小白鞋') })).toThrow(/鞋履/);
    expect(() => recommendLocally({ wardrobe, conditions: conditions('不穿白衬衫') })).toThrow(/固定和排除/);
    expect(() => recommendLocally({ wardrobe:[...wardrobe,{...white,id:'double'}], conditions:conditions('想穿小白鞋') })).toThrow(/多件/);
    expect(() => recommendLocally({ wardrobe:wardrobe.slice(1), conditions:conditions('') })).toThrow(/暂停/);
    const dress = testGarment('d', { category:'dress' });
    expect(() => recommendLocally({ wardrobe:[...wardrobe,dress], conditions:{ selection:{...emptySelection(),keep:['top','d']} } })).toThrow(/连衣裙/);
    expect(recommendLocally({ wardrobe:[...wardrobe,dress], conditions:{ selection:{...emptySelection(),avoidCategories:['top']} } }).garmentIds).toContain('d');
  });
  it('不循环，调序也不行，单件换回仍然可以', () => {
    const extra = { ...top, id: 'T2' };
    const seen: string[][] = [];
    for (let i=0; i<4; i++) {
      const r = recommendLocally({ wardrobe: [...wardrobe,extra], conditions: {}, seen,
        operation: i ? { kind: 'swap-outfit', currentGarmentIds: seen[i-1] } : undefined });
      seen.push([...r.garmentIds].reverse());
    }
    expect(new Set(seen.map(combinationKey)).size).toBe(4);
    expect(() => recommendLocally({ wardrobe: [...wardrobe,extra], conditions: {}, seen })).toThrow(/都看过/);
    expect(recommendLocally({ wardrobe, conditions: {}, seen, operation: {
      kind:'swap-item', currentGarmentIds:['top','bottom','white'], targetGarmentId:'white',targetCategory:'shoes'
    } }).garmentIds).toEqual(['top','bottom','black']);
    expect(() => planChoices({ wardrobe, conditions:conditions(''), operation: {
      kind:'swap-item', currentGarmentIds:['top','bottom','white'], targetGarmentId:'top',targetCategory:'top'
    } })).toThrow(/解除固定/);
  });
  it('步行备注按场景生效，并且以明确的固定为先', () => {
    const walking = [{ id:'white', fit:'rubs' as const },{id:'black', fit:'comfortable' as const}];
    const input = { wardrobe, conditions: { ...conditions('要走路'), walking } };
    expect(recommendLocally(input).garmentIds).toContain('black');
    expect(recommendLocally(input).reason).toContain('适合走路');
    input.conditions.selection.keep.push('white');
    expect(recommendLocally(input).reason).toContain('磨脚');
    expect(recommendLocally({ wardrobe, conditions: {...conditions('居家'), walking} }).reason).not.toMatch(/磨脚|走路/);
  });
  it('200 件免 Key 推荐不遍历全部 625 万套，扩大候选后仍可选到末位单品', () => {
    const large: Garment[] = ['top','bottom','shoes','outerwear'].flatMap(slot =>
      Array.from({length:50}, (_,i) => testGarment(slot+i, {category:slot as Garment['category']})));
    const t = performance.now();
    const result = recommendLocally({ wardrobe:large, conditions:{} });
    const elapsed = performance.now() - t;
    console.info('200 件衣物单次免 Key 推荐耗时（ms）', Math.round(elapsed));
    expect(result.garmentIds).toContain('shoes0');
    expect(elapsed).toBeLessThan(800);
    const shoes = large.filter(g => g.category === 'shoes');
    const seen = shoes.slice(0,49).map(s => [s.id,'top','bottom']);
    expect(recommendLocally({ wardrobe:[top,bottom,...shoes], conditions:{}, seen }).garmentIds).toContain(shoes[49].id);
  });
});
describe('服务端边界', () => {
  it('无密钥真实走 Node 引擎，不发模型请求。保留 500 字偏好及前缀', async () => {
    vi.stubEnv('OPENROUTER_API_KEY',''); vi.stubGlobal('fetch',vi.fn());
    expect((await (await GET()).json()).recommendation.engine).toBe('local');
    const result = await send({ wardrobe, conditions:{ ...conditions('上班，不穿小白鞋'), memory:['【explicit】'+'夏'.repeat(500)] } });
    expect(result.status).toBe(200);
    expect((await result.json()).data).toMatchObject({ garmentIds:['top','bottom','black'], knowledgeVersion:'local-smart-v1' });
    expect((await send({wardrobe:wardrobe.slice(0,3),conditions:conditions('不穿小白鞋')})).status).toBe(422);
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([['top'],['top','bottom','white'],['top','bottom','black']])('模型缺少位置、违反排除、返回已看过的组合均不能保存 %s', async (...ids) => {
    vi.stubEnv('OPENROUTER_API_KEY','unit-test'); vi.stubEnv('AI_MODEL','fake');
    const fetcher = vi.fn(async () => Response.json({ choices:[{message:{content:JSON.stringify({garmentIds:ids,reason:'示例'})}}] }));
    vi.stubGlobal('fetch',fetcher);
    const response = await send({ wardrobe:[...wardrobe,{ ...black,id:'other-shoe' }], conditions:conditions('不穿小白鞋'), seen: [['black','bottom','top']] });
    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe('AI_INVALID_RESPONSE');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('所有部位都没有备选时，云端不发起请求', async () => {
    vi.stubEnv('OPENROUTER_API_KEY','unit-test'); vi.stubEnv('AI_MODEL','fake'); vi.stubGlobal('fetch',vi.fn());
    const response = await send({ wardrobe, conditions:conditions('不穿小白鞋'), seen:[['bottom','black','top']] });
    expect(response.status).toBe(422);
    expect((await response.json()).error).toMatchObject({code:'NO_ALTERNATIVE',retryable:false});
    expect(fetch).not.toHaveBeenCalled();
  });
  it('同一泛称对多件同类生效，云端不会收到被排除的鞋的备注', () => {
    const plan = planChoices({ wardrobe:[...wardrobe,{...white,name:'小白鞋',id:'two'}],
      conditions:{ ...conditions('步行，不穿小白鞋'), walking:[{ id:'white',fit:'rubs' }] } });
    expect(plan.eligible.map(g=>g.id)).toEqual(['top','bottom','black']);
    expect(plan.modelConditions.walking).toBeUndefined();
  });
  it('无 Content-Length 的超长请求在读取时被拦下', async () => {
    const response = await send({ unexpected:'x'.repeat(2100000) });
    expect((await response.json()).error.message).toContain('过大');
  });
});

it('201 件衣物在浏览器发送和 Node 调模型之前都被说明上限',async () => {
  const input = { wardrobe:Array.from({length:201},(_,i)=>({...top,id:String(i)})),conditions:{} };
  const fetcher = vi.fn();
  await expect(requestAIRecommendation(input,{fetcher})).rejects.toThrow(/200 件/);
  expect(fetcher).not.toHaveBeenCalled();
  vi.stubEnv('OPENROUTER_API_KEY','unit-test'); vi.stubEnv('AI_MODEL','fake'); vi.stubGlobal('fetch',vi.fn());
  const response = await send(input);
  expect(response.status).toBe(422);
  expect((await response.json()).error.message).toMatch(/200 件/);
  expect(fetch).not.toHaveBeenCalled();
});

it('自动分析只描述照片，不推断用户的喜恶', () => {
  expect(objectiveAnalysis('上衣偏白，我喜欢浅色！用户偏爱皮鞋；直筒下装。')).toBe('上衣偏白。直筒下装');
  expect(objectiveAnalysis('你不喜欢黑色。')).not.toMatch(/喜欢|黑色/);
});

it('未写理由的永久反馈按整套评分，不会误伤其他组合或覆盖本次明确选择', async () => {
  const baseline = recommendLocally({wardrobe,conditions:{}}).garmentIds;
  const rating = {garmentIds:[...baseline].reverse(),choice:'dislike' as const};
  const next = recommendLocally({wardrobe,conditions:{outfitFeedback:[rating]}});
  expect(next.garmentIds).toEqual(['top','bottom',baseline.includes('white') ? 'black' : 'white']);
  const fixed = recommendLocally({wardrobe,conditions:{outfitFeedback:[rating],selection:{...emptySelection(),keep:baseline}}});
  expect(fixed.garmentIds).toEqual(baseline);
  expect(fixed.reason).toContain('标过不喜欢');
  const preferred = recommendLocally({wardrobe,conditions:{outfitFeedback:[{garmentIds:next.garmentIds,choice:'like'}]}});
  expect(preferred.garmentIds).toEqual(next.garmentIds);
  expect(preferred.reason).toContain('标过喜欢');
  const plan = planChoices({wardrobe,conditions:{outfitFeedback:[rating],selection:{...emptySelection(),avoid:[baseline[2]]}}});
  expect(plan.modelConditions.outfitFeedback).toBeUndefined();
  vi.stubEnv('OPENROUTER_API_KEY','');
  const response = await send({wardrobe,conditions:{outfitFeedback:[rating]}});
  expect((await response.json()).data.garmentIds).toEqual(next.garmentIds);
  for (const ids of [['top','white'],['top','bottom','missing'],['top','bottom','white','black']]) {
    const bad = await send({wardrobe,conditions:{outfitFeedback:[{garmentIds:ids,choice:'like'}]}});
    expect(bad.status).toBe(422);
  }
});

it('旧页面显示免 Key，服务重启切到云端时先停止，原图和推荐输入均未发出', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({recommendation:{engine:'cloud'}}));
  const input = {
    wardrobe,
    conditions:{preference:{text:'开会',imageIds:['ref']}},
    referenceImages:new Map([['ref',new Blob(['private-photo'],{type:'image/jpeg'})]])
  };
  await expect(requestAIRecommendation(input,{fetcher,expectedEngine:'local'})).rejects.toMatchObject({code:'ENGINE_CHANGED'});
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('/api/capabilities',expect.objectContaining({cache:'no-store'}));
  expect(fetcher.mock.calls[0][1]?.body).toBeUndefined();
});

it('仅文本的推荐在页面显示免 Key 时也会阻止服务端意外改用云端',async () => {
  vi.stubEnv('OPENROUTER_API_KEY','unit-test'); vi.stubEnv('AI_MODEL','fake');
  const provider = vi.fn();
  vi.stubGlobal('fetch',provider);
  const fetcher = vi.fn<typeof fetch>(async (_,init)=>POST(new Request('http://localhost/api/recommendation',init)));
  await expect(requestAIRecommendation({wardrobe,conditions:{}},{fetcher,expectedEngine:'local'}))
    .rejects.toMatchObject({code:'ENGINE_CHANGED',status:409});
  expect(provider).not.toHaveBeenCalled();
});

it('用户已知且服务确认用云端时仍可提交参考图，限明确开启的图片',async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({recommendation:{engine:'cloud'}}))
    .mockResolvedValueOnce(Response.json({ok:true,data:{garmentIds:['top','bottom','white'],reason:'已搭配',knowledgeVersion:'v1'}}));
  await requestAIRecommendation({wardrobe,conditions:{preference:{text:'开会',imageIds:['shown']}},
    referenceImages:new Map([['shown',new Blob(['test'],{type:'image/jpeg'})]])},{fetcher,expectedEngine:'cloud'});
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][1]?.headers).toMatchObject({'x-wearwise-recommendation-engine':'cloud'});
  const body = fetcher.mock.calls[1][1]?.body as FormData;
  expect(body.get('image:shown')).toBeInstanceOf(File);
});
