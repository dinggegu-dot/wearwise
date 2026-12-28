import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { DemoService, DEMO_CATALOG } from '@/modules/demo';
import { looks, matchPiece, piecesFor, seasons } from '@/modules/demo/seasons';
import { completeOutfit } from '@/modules/recommendation/choices';
import { recommendLocally } from '@/modules/recommendation/local-smart-engine';
import { DexieDemoStore, WearWiseDatabase } from '@/shared/infrastructure/database';
import { WearLog } from '@/shared/infrastructure/wear-log';
import { dayPrefix } from '@/modules/wear-log';
import { testGarment } from '../fixtures/recommendation';

const open:WearWiseDatabase[]=[];
async function sample() {
  const db = new WearWiseDatabase('wearwise-test-demo-'+crypto.randomUUID());
  open.push(db);
  const demo = new DemoService(new DexieDemoStore(db));
  await demo.seed();
  return {db, demo, log:new WearLog(db), wardrobe:await db.garments.toArray()};
}
afterEach(async()=>{for(const db of open.splice(0)) await db.delete();});

it('每季两套男装，八种不同的完整组合，固定整套生成时物品一致',async()=>{
  const {wardrobe,log}=await sample();
  const rotation=await log.profile(wardrobe);
  expect(new Set(looks.map(l=>l.id))).toHaveLength(8);
  expect(new Set(looks.map(l=>[...l.slugs].sort().join('/')))).toHaveLength(8);
  expect(new Set(looks.flatMap(l=>l.slugs))).toHaveLength(12);
  for (const season of seasons) {
    const selected=looks.filter(look=>look.season===season);
    expect(selected).toHaveLength(2);
    for (const look of selected) {
      expect(new URL(look.edition.url).hostname).toBe('www.ralphlauren.com');
      const specs=piecesFor(look);
      const matching=specs.map(s=>matchPiece(s,wardrobe)!.g);
      expect(matching.some(g=>g.category==='dress')).toBe(false);
      expect(completeOutfit(matching)).toBe(true);
      expect(matching.map(g=>g.name)).toEqual(specs.map(s=>s.name));
      const keep=matching.map(g=>g.id);
      const result=recommendLocally({wardrobe,conditions:{rotation,selection:{
        keep,avoid:[],avoidCategories:matching.length===3?['outerwear']:[]
      }}});
      expect([...result.garmentIds].sort()).toEqual([...keep].sort());
    }
  }
});

it('只有同款式与相近色能自动替代，不用背心配西装，也不拿拖鞋替代皮鞋',()=>{
  const shirt=DEMO_CATALOG.find(g=>g.slug==='shirt-white')!;
  const derby=DEMO_CATALOG.find(g=>g.slug==='derby-brown')!;
  const neutral=testGarment('one',{category:'top',name:'白色长袖衬衣',color:'白色',warmth:'light'});
  expect(matchPiece(shirt,[neutral])?.same).toBe(false);
  expect(matchPiece(shirt,[{...neutral,name:'白色无袖背心'}])).toBeUndefined();
  expect(matchPiece(shirt,[{...neutral,pause:{resumeOn:null,since:new Date().toISOString()}}])).toBeUndefined();
  expect(matchPiece(shirt,[{...neutral,deletedAt:new Date().toISOString()}])).toBeUndefined();
  expect(matchPiece(derby,['棉拖','露趾凉鞋','骑行鞋','拖鞋'].map(name=>testGarment(name,{
    category:'shoes',name,color:derby.color,material:derby.material,warmth:derby.warmth
  })))).toBeUndefined();
});

it('新示例的日历与索引一次建好。近 30 天有 8 个实穿日，3 件可用闲置单品',async()=>{
  const {db,log} = await sample();
  const summary=await log.overview();
  expect(summary.recent).toHaveLength(11);
  expect(summary.recent.every(day=>day.id.startsWith('sample-') && day.status==='worn')).toBe(true);
  expect(summary.days).toBe(8);
  expect(summary.idle.map(g=>g.last)).toEqual([52,45,36]);
  expect(summary.frequent[0].month).toBe(5);
  expect(await db.wearEntries.count()).toBe(summary.recent.reduce((s,d)=>s+d.choice.garmentIds.length,0));
  expect(await log.get()).toBeUndefined();
});

it('旧示例库保留改名、暂停、删除、用户偏好，升级不回填虚构历史',async()=>{
  const {db,demo,wardrobe,log}=await sample();
  const [g,h,i]=wardrobe;
  await db.garments.update(g.id,{name:'手工改名',revision:2});
  await db.garments.update(h.id,{pause:{resumeOn:null,since:new Date().toISOString()}});
  await db.garments.update(i.id,{deletedAt:new Date().toISOString()});
  await db.meta.put({key:'demoSeedVersion',value:2});
  await db.state.where('key').startsWith(dayPrefix).delete();
  await db.wearEntries.clear();
  const before=await db.garments.toArray(),prefs=await db.preferences.toArray();
  await demo.seed();
  expect(await db.garments.toArray()).toEqual(before);
  expect(await db.preferences.toArray()).toEqual(prefs);
  expect(await log.recent()).toHaveLength(0);
  expect(await db.wearEntries.count()).toBe(0);
  expect((await db.meta.get('demoSeedVersion'))?.value).toBe(3);
  await demo.seed(true);
  expect((await log.overview()).days).toBe(8);
});

it('v1 仅剩偏好也不能被当作空库覆盖',async()=>{
  const {db,demo}=await sample();
  await db.garments.clear();
  await db.meta.put({key:'demoSeedVersion',value:1});
  const before=await db.preferences.toArray();
  await demo.seed();
  expect(await db.preferences.toArray()).toEqual(before);
});
