import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { POST } from '@/app/api/recommendation/route';
import { asProfile, isIdle, modelRotation, profileSchema, shiftDate, summarizeWear, type WearProfile } from '@/modules/wear-log/analysis';
import { beijingDate } from '@/shared/domain/beijing-date';
import { confirmedEntries, dayPrefix } from '@/modules/wear-log';
import { WearLog } from '@/shared/infrastructure/wear-log';
import { WearWiseDatabase } from '@/shared/infrastructure/database';
import { recommendLocally } from '@/modules/recommendation/local-smart-engine';
import { emptySelection, planChoices } from '@/modules/recommendation/choices';
import { testGarment } from '../fixtures/recommendation';
import { cleanup, seedWardrobe, services } from '../round2/helpers';

afterEach(async () => { vi.unstubAllEnvs(); await cleanup(); });
const today = '2026-12-28';
const date = (days:number) => shiftDate(today,-days);
const wardrobe = [
  testGarment('a',{name:'常穿衬衫'}), testGarment('b',{name:'牛津衬衫'}),
  testGarment('p',{category:'bottom'}), testGarment('s',{category:'shoes'})
].map(g=>({...g,createdAt:'2026-12-27T00:00:00.000Z'}));
const rows = [0,1,6,7,15,29,30,31].map(days=>({date:date(days),garmentId:'a'}))
  .concat([{date:date(52),garmentId:'b'}]);
const summary = summarizeWear(wardrobe,rows,today);
const profile = (mode:WearProfile['mode']) => asProfile(summary,mode)!;

it('窗口按北京日期，包含今天，排除未来、其他用户和同日重复；未记录与闲置分开',()=>{
  const ctx = summarizeWear(wardrobe,[...rows,...rows,{date:date(-1),garmentId:'b'},{date:today,garmentId:'x'}],today);
  expect(ctx.byId.get('a')).toMatchObject({month:6,week:3,last:0});
  expect(ctx.days).toBe(6);
  expect(ctx.idle.map(s=>s.id)).toEqual(['b']);
  expect(ctx.byId.get('b')).toMatchObject({month:0,last:52});
  expect(ctx.byId.get('p')).toMatchObject({last:null,unlogged:1});
  expect(asProfile(ctx,'off')).toBeUndefined();
  expect(asProfile(summarizeWear(wardrobe,[],today),'rediscover')).toBeUndefined();
  const old = summarizeWear([{...wardrobe[0],createdAt:date(30)+'T01:00:00Z'}],[],today);
  expect(isIdle(old.byId.get('a'))).toBe(true);
  expect(old.byId.get('a')?.last).toBeNull();
});

it('同一候选集只变记录或策略即可复现实穿轮换，锁定与排除始终优先',()=>{
  const run = (rotation?:WearProfile) => recommendLocally({wardrobe,conditions:{rotation}});
  expect(run().garmentIds).toContain('a');
  expect(run(profile('balanced')).garmentIds).toContain('b');
  expect(run(profile('familiar')).reason).toContain('6 次');
  expect(run(profile('familiar')).garmentIds).toContain('a');
  expect(run(profile('rediscover')).reason).toContain('52 天前');
  for (const selection of [{ ...emptySelection(), avoid:['b'] }, { ...emptySelection(), keep:['a'] }]) {
    const input = {wardrobe, conditions:{rotation:profile('rediscover'),selection}};
    expect(recommendLocally(input).garmentIds).toContain('a');
    expect(planChoices(input).modelConditions.rotation?.items.map(g=>g.id)).toEqual(['a']);
  }
  const changed = recommendLocally({wardrobe,conditions:{rotation:profile('familiar')},
    operation:{kind:'swap-item',currentGarmentIds:['b','p','s'],targetGarmentId:'b',targetCategory:'top'}});
  expect(changed.garmentIds).toEqual(['a','p','s']);
});

it('同穿关系只来自两天以上的实穿，不把日期或统计明细交给第三方',()=>{
  const together = summarizeWear(wardrobe,[...rows,...[1,6,7].map(n=>({date:date(n),garmentId:'p'}))],today);
  const rotation = asProfile(together,'familiar')!;
  expect(rotation.pairs).toEqual([{a:'a',b:'p',days:3}]);
  expect(recommendLocally({wardrobe,conditions:{rotation}}).reason).toContain('一起穿了 3 次');
  expect(modelRotation({rotation},wardrobe)).toEqual({rotationHints:{prefer:['a','p'],restToday:[]}});
});

it('真实 Node 路由与浏览器使用同一排序，拒绝越界频次、重复或无效 ID',async()=>{
  vi.stubEnv('OPENROUTER_API_KEY','');vi.stubEnv('AI_MODEL','');
  const send = (rotation:unknown) => POST(new Request('http://localhost/api/recommendation',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wardrobe,conditions:{rotation}})
  }));
  const p = profile('rediscover');
  expect(profileSchema.parse(p)).toEqual(p);
  const reply = await send(p);
  expect(reply.status).toBe(200);
  expect((await reply.json()).data.garmentIds).toContain('b');
  for (const items of [[p.items[0],p.items[0]],[{...p.items[0],week:8}],[{...p.items[0],month:0}],
    [{...p.items[0],date:today}],[{...p.items[0],id:'forged'}]]) {
    expect([400,422]).toContain((await send({...p,items})).status);
  }
});

async function setup() {
  const {db,wardrobe:service,session} = services();
  const ids = await seedWardrobe(service);
  const pieces = (await service.list()).filter(g=>[ids.T1,ids.B1,ids.S1].includes(g.id));
  const log = new WearLog(db);
  return {db,log,ids,pieces,service,session};
}

it('索引与日记同一事务，换掉的鞋、计划、跳过和撤销均不计，跨标签写冲突和缺图回滚',async()=>{
  const {db,log,pieces,ids} = await setup();
  const yesterday = shiftDate(beijingDate(),-1);
  const d = (await log.record(yesterday,pieces))!;
  expect(await db.wearEntries.count()).toBe(3);
  const changed = (await log.mark(d,'changed',{fromId:ids.S1,toId:ids.S2}))!;
  expect((await log.overview()).byId.get(ids.S1)?.month).toBe(0);
  expect((await log.overview()).byId.get(ids.S2)?.last).toBe(1);
  await expect(log.record(yesterday,pieces,d)).rejects.toThrow(/变化/);
  expect(await db.wearEntries.get([ids.S2,yesterday])).toBeDefined();
  const skipped = (await log.mark(changed,'skipped'))!;
  expect(await db.wearEntries.count()).toBe(0);
  const planned = (await log.mark(skipped,'planned'))!;
  expect(await db.wearEntries.count()).toBe(0);
  const confirmed = (await log.mark(planned,'worn'))!;
  await db.media.delete(pieces[0].imageId);
  await expect(log.record(yesterday,pieces,confirmed)).rejects.toThrow(/照片/);
  expect(await db.wearEntries.count()).toBe(3);
  expect(await log.get(yesterday)).toEqual(confirmed);
  await log.undo(confirmed);
  expect(await db.wearEntries.count()).toBe(0);
});

it('补记校验日期、修订、暂停、类别完整性，关闭轮换时不返回画像',async()=>{
  const {db,log,pieces,service,ids} = await setup();
  for (const day of ['2025-02-29','2099-01-01','']) await expect(log.record(day,pieces)).rejects.toThrow(/日期/);
  await expect(log.record(beijingDate(),pieces.slice(1))).rejects.toThrow(/上衣/);
  await expect(log.record(beijingDate(),[pieces[0],...pieces])).rejects.toThrow(/只选/);
  await log.record(beijingDate(),pieces);
  expect((await log.profile(pieces))?.items).toHaveLength(3);
  await log.setRotation('off');
  expect(await new WearLog(db).profile(pieces)).toBeUndefined();
  await service.pause(ids.T1,'2099-01-01');
  await expect(log.record(shiftDate(beijingDate(),-1),pieces)).rejects.toThrow(/不可用/);
});

it('隔离旧库升级 v4 → v5，回填实穿索引，保留其他状态和换前照片', async () => {
  const {log,pieces,ids} = await setup();
  const d = (await log.record(beijingDate(),pieces))!;
  const day = (await log.mark(d,'changed',{fromId:ids.S1,toId:ids.S2}))!;
  const name = 'wearwise-test-migration-' + crypto.randomUUID();
  const legacy = new Dexie(name);
  legacy.version(4).stores({state:'key'});
  await legacy.table('state').bulkAdd([
    {key:dayPrefix+day.date,value:day},{key:'other',value:'保留'},
    {key:dayPrefix+'2026-01-01',value:day},{key:dayPrefix+'bad',value:{}}
  ]);
  legacy.close();
  const next = new WearWiseDatabase(name);
  try {
    await next.open();
    expect(next.verno).toBe(5);
    expect(await next.wearEntries.toArray()).toEqual(expect.arrayContaining(confirmedEntries(day)));
    expect(await next.wearEntries.count()).toBe(3);
    const migrated = new WearLog(next);
    expect(await migrated.get()).toEqual(day);
    expect((await migrated.overview()).quarantined).toBe(2);
    expect(await migrated.recent()).toEqual([day]);
    expect(await migrated.get('2026-01-01')).toBeUndefined();
    expect((await next.state.get('other'))?.value).toBe('保留');
  } finally { await next.delete(); }
});

it('保存推荐的最后一次事务检查能拦下另一页撤销实穿或关闭记忆',async()=>{
  const {db,log,pieces,session} = await setup();
  await session.saveSettingsDraft({...await session.getSettingsDraft(),weather:false});
  const day = (await log.record(beijingDate(),pieces))!;
  for (const operation of [()=>log.undo(day),()=>log.setRotation('off')]) {
    const {guard}=await session.newRoundContext();
    await operation();
    await expect(session.commitNewRound({guard,weather:null,result:{garmentIds:pieces.map(g=>g.id),reason:'旧统计'},memoryUsed:true})).rejects.toThrow(/轮换方式/);
    expect(await db.results.count()).toBe(0);
  }
});
it('删除整套衣物不抹掉已经确认的天数',()=>{
  expect(summarizeWear([],rows,today)).toMatchObject({days:6,frequent:[],idle:[]});
});
