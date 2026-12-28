import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WearWiseDatabase, DexieDemoStore, DexieRecommendationStore } from '@/shared/infrastructure/database';
import { DemoService, DEMO_CATALOG, createDemoFile, findDemoRawSample, findDemoInspiration, DEMO_RAW_GARMENT_SAMPLES, DEMO_INSPIRATION_SAMPLES } from '@/modules/demo';
import { openingPhotos, openingPreviews } from '@/modules/home/opening';
import type { DemoSeedPayload } from '@/modules/demo';
import { RecommendationService } from '@/modules/recommendation/service';
import { RuleRecommendationEngine } from '@/modules/recommendation';
import { ExampleWeatherProvider } from '@/modules/weather';
const opened: WearWiseDatabase[]=[];
function setup() {const db=new WearWiseDatabase(`wearwise-test-demo-${crypto.randomUUID()}`);opened.push(db);return {db,demo:new DemoService(new DexieDemoStore(db))};}
afterEach(async()=>{vi.unstubAllGlobals();for(const db of opened.splice(0))await db.delete();});
describe('示例数据库',()=>{
 it('只给首版示例中同一件原始衣物的照片提供预览，同名新衣、换图和新一轮均排除',async()=>{
  let data!: DemoSeedPayload;
  await new DemoService({seed:async payload=>{ data = payload; }}).seed();
  const {homeResult:current,homeState:state}=data;
  const pictures = openingPhotos(Object.fromEntries([
    ...DEMO_CATALOG, ...DEMO_INSPIRATION_SAMPLES
  ].map(item=>[item.assetPath,item.assetPath])));
  const items = data.garments.map(e=>e.garment);
  const original = openingPreviews(pictures,state,current,items);
  expect(original.size).toBe(3);
  const shirt = items.find(g=>g.name==='白色棉质衬衫')!;
  expect(original.has(shirt.imageId)).toBe(true);
  const sameName = {...shirt,id:'other',imageId:'other-photo'};
  const rest = items.filter(g=>g!==shirt);
  const changed = openingPreviews(pictures,state,current,[sameName,...rest]);
  expect(changed.has(sameName.imageId)).toBe(false);
  expect(changed.has(shirt.imageId)).toBe(false);
  expect(openingPreviews(pictures,state,current,[{...shirt,imageId:'replace'},...rest]).size).toBe(2);
  expect(openingPreviews(pictures,{...state!,revision:2},current,items).size).toBe(0);
 });
 it('并发初始化一次写入十二件衣物与完整三源记忆，重置递增版本并拒绝旧快照',async()=>{
  const {db,demo}=setup(); await Promise.all([demo.seed(),demo.seed()]);
  expect(await db.garments.count()).toBe(12);
  expect(await db.media.count()).toBe(13); // 12 件衣橱单品 + 1 条预置实拍穿搭灵感
  expect(await db.inspirations.count()).toBe(1);
  const prefs = await db.preferences.toArray();
  expect(prefs.some(p => p.group === 'explicit')).toBe(true);
  expect(prefs.some(p => p.group === 'inspiration')).toBe(true);
  expect(prefs.some(p => p.group === 'feedback')).toBe(true);
  expect(await db.results.count()).toBe(1);
  expect((await db.state.get('home.state'))?.value).toBeTruthy();

  const before=Number((await db.meta.get('wardrobeRevision'))?.value);
  const store=new DexieRecommendationStore(db);const service=new RecommendationService(store,new RuleRecommendationEngine());
  const old=await service.generate(await new ExampleWeatherProvider().current('深圳'),'日常休闲',crypto.randomUUID());
  expect(old.records.length).toBeGreaterThan(0);await demo.seed(true);
  expect(await db.garments.count()).toBe(12); expect((await db.meta.get('wardrobeRevision'))?.value).toBe(before+1);
  await expect(store.saveBatch(old.records,before)).rejects.toThrow('衣橱已改变');
  await expect(store.activate({batchId:'old',city:'深圳',style:'日常休闲',weatherFingerprint:'',wardrobeRevision:before})).rejects.toThrow('衣橱已改变');
  expect(await service.restore()).toEqual([]);
 });
 it('重置发生写入错误时旧数据完整保留',async()=>{
  const {db,demo}=setup();await demo.seed(); const ids=(await db.garments.toArray()).map(g=>g.id).sort();
  db.garments.hook('creating',()=>{throw new Error('故障注入');});
  await expect(demo.seed(true)).rejects.toThrow('故障注入');
  expect((await db.garments.toArray()).map(g=>g.id).sort()).toEqual(ids);expect(await db.media.count()).toBe(13);
 });
 it('旧版 v1 示例库自动无损升级至 v3 四季胶囊衣橱',async()=>{
  const {db,demo}=setup();
  await db.meta.put({ key: 'demoSeedVersion', value: 1 });
  await db.meta.put({ key: 'wardrobeRevision', value: 1 });
  await demo.seed(false);
  expect(await db.garments.count()).toBe(12);
  expect((await db.meta.get('demoSeedVersion'))?.value).toBe(3);
 });
 it('禁止在真实库调用重置',async()=>{const db=new WearWiseDatabase(`wearwise-test-real-${crypto.randomUUID()}`);opened.push(db);await expect(new DemoService(new DexieDemoStore(db)).seed(true)).rejects.toThrow('仅可初始化示例衣橱');});
});

describe('示例素材恢复', () => {
  it('首次素材齐备后重开不重复请求，重置仍加载素材',async()=>{
    const {db,demo}=setup();
    vi.stubGlobal('window',{});
    const network = vi.fn(async()=>new Response(new Blob(['demo'],{type:'image/jpeg'})));
    vi.stubGlobal('fetch',network);
    await demo.seed();
    expect(network).toHaveBeenCalledTimes(13);
    const existing=await db.garments.toCollection().primaryKeys();
    await demo.seed();
    expect(network).toHaveBeenCalledTimes(13);
    expect(await db.garments.toCollection().primaryKeys()).toEqual(existing);
    await demo.seed(true);
    expect(network).toHaveBeenCalledTimes(26);
    expect(await db.garments.toCollection().primaryKeys()).not.toEqual(existing);
  });
  it.each([1, 13])('首次失败 %i 张时，重试只修复内置线稿', async failures => {
    const { db, demo } = setup();
    let remaining = failures;
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', async () => remaining-- > 0 ? new Response('<html>error</html>')
      : new Response(new Blob(['demo'], { type: 'image/jpeg' })));
    await demo.seed();
    const old = await db.media.toArray();
    expect(old.filter(m => m.blob.type === 'image/svg+xml')).toHaveLength(failures);
    const [edited, replaced, extra] = await db.garments.toArray();
    await db.garments.update(edited.id, { name: '用户修改', revision: 2 });
    await db.media.put({ id: replaced.imageId, blob: new Blob(['user'], { type: 'image/jpeg' }) });
    await db.garments.add({ ...extra, id: 'new', name: '新增', imageId: 'new-image' });
    await db.media.add({ id: 'new-image', blob: new Blob(['extra'], { type: 'image/png' }) });
    const before = await Promise.all([db.garments.toArray(), db.preferences.toArray(), db.results.toArray(), db.inspirations.toArray()]);
    await demo.seed();
    expect(await Promise.all([db.garments.toArray(), db.preferences.toArray(), db.results.toArray(), db.inspirations.toArray()])).toEqual(before);
    for (const { id, blob } of old) {
      const saved = (await db.media.get(id))!.blob;
      if (id === edited.imageId) expect(await saved.text()).toEqual(await blob.text());
      else if (id === replaced.imageId) expect(await saved.text()).toBe('user');
      else expect(saved.type).toBe('image/jpeg');
    }
    expect(await (await db.media.get('new-image'))!.blob.text()).toBe('extra');
  });

  it('同名外部文件不触发预设', () => {
    const raw = DEMO_RAW_GARMENT_SAMPLES[0], inspiration = DEMO_INSPIRATION_SAMPLES[0];
    const blob = new Blob(['image'], { type: 'image/jpeg' });
    expect(findDemoRawSample(createDemoFile(raw, blob))).toBe(raw);
    expect(findDemoInspiration(createDemoFile(inspiration, blob))).toBe(inspiration);
    expect(findDemoRawSample(new File([blob], raw.filename))).toBeUndefined();
    expect(findDemoInspiration(new File([blob], inspiration.filename))).toBeUndefined();
  });
});
