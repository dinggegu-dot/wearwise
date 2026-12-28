import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { cleanup, services, garment } from '../round2/helpers';
import { WearLog } from '@/shared/infrastructure/wear-log';
import { WardrobeBackup } from '@/shared/infrastructure/wardrobe-backup';
import { summarizeInspirations } from '@/modules/inspiration/summaries';
import { illustration } from '@/modules/demo';
afterEach(cleanup);

async function seed() {
  const source = services();
  const { wardrobe, session, db } = source;
  const log = new WearLog(db);
  const ids: string[] = [];
  for (const category of ['top','bottom','shoes'] as const) {
    const g = await wardrobe.add(garment(category,category), illustration(category,category==='top'?'白色':'中蓝色'));
    ids.push(g.id);
  }
  await log.setWalking(ids[2],'comfortable');
  const reference = await session.addReferenceImage(new Blob(['temporary-image']));
  await session.saveSettingsDraft({ ...(await session.getSettingsDraft()), weather:false,
    preference: { enabled:true, text:'temporary-draft', styleTags:[], imageIds:[reference] } });
  const round = await session.commitNewRound({ weather:null, result: { garmentIds:ids,reason:'今天' } });
  await log.mark((await log.choose(round.currentResultId))!,'worn');
  await log.setRotation('rediscover');
  await session.saveFeedback({ expectedRoundId:round.roundId,resultId:round.currentResultId,scope:'permanent',choice:'like',reason:'简约' });
  await session.saveFeedbackDraft({ roundId:round.roundId,resultId:round.currentResultId,scope:'once',choice:'dislike',reason:'private-unsent' });
  await source.inspiration.create({name:'一张图',analysis:'配色',tags:[]}, new Blob([readFileSync('tests/fixtures/synthetic-shirt.jpg')], {type:'image/jpeg'}));
  const backup = new WardrobeBackup(db,'real');
  return { source, ids, reference, file:await backup.exportFile(), backup };
}

it('本机备份预览不写入，恢复图片、偏好、穿着记录和鞋履备注，排除密钥、草稿与临时图片', async () => {
  const { file, reference, ids, backup } = await seed();
  const target = services();
  const restore = new WardrobeBackup(target.db, 'real');
  expect(await restore.preview(file)).toMatchObject({garments:3, days:1, notes:1, preferences:1, inspirations:1});
  expect(await target.db.garments.count()).toBe(0);
  const text = await file.text();
  for (const privateText of [reference, 'temporary-image','temporary-draft','private-unsent','apiKey']) expect(text).not.toContain(privateText);
  await restore.restore(file);
  expect((await target.wardrobe.list()).map(g => g.id).sort()).toEqual([...ids].sort());
  expect(await target.db.media.count()).toBe(4);
  const log = new WearLog(target.db);
  expect((await log.get())?.choice.garmentIds).toEqual(ids);
  expect(await log.rotation()).toBe('rediscover');
  expect(await target.db.wearEntries.count()).toBe(3);
  expect((await log.notes())[0]).toEqual({id:ids[2],fit:'comfortable'});
  expect((await target.preferences.listActive())[0].feedback?.outfit.garmentIds).toEqual(ids);
  await expect(backup.restore(file)).rejects.toThrow(/已有/);
  await expect(restore.restore(file)).rejects.toThrow(/已有/);
  expect(await target.db.media.count()).toBe(4);
});

it('阻止版本、数据归属、悬空引用、重复、图片损坏和额外内容，目标数据库仍为空', async () => {
  const { file } = await seed();
  const target = services();
  const backup = new WardrobeBackup(target.db,'real');
  const length = new DataView(await file.slice(0,4).arrayBuffer()).getUint32(0);
  const header = await file.slice(4,4+length).text();
  const rewrite = (text:string) => {
    const head = new TextEncoder().encode(text);
    const prefix = new DataView(new ArrayBuffer(4)); prefix.setUint32(0,head.length);
    return new Blob([prefix.buffer,head,file.slice(4+length)]);
  };
  const duplicate = JSON.parse(header);
  duplicate.days.push(duplicate.days[0]);
  for (const bad of [
    rewrite(header.replace('"version":1','"version":2')), rewrite(header.replace('"real"','"demo"')),
    rewrite(header.replace('"imageId":"','"imageId":"missing-')), rewrite(JSON.stringify(duplicate)),
    new Blob([file.slice(0,-1),'X']), new Blob([file,'EXTRA']), file.slice(0,-50)
  ]) await expect(backup.restore(bad)).rejects.toThrow();
  expect(await target.db.media.count()).toBe(0);
  expect(await target.db.garments.count()).toBe(0);
  await expect(new WardrobeBackup(target.db,'demo').restore(file)).rejects.toThrow(/真实衣橱/);
});

it('拒绝包含外部引用的自定义 SVG，不把它当作内置手工插画', async () => {
  const { db, wardrobe } = services();
  await wardrobe.add(garment('上衣','top'),new Blob(['<svg><image href="elsewhere"/></svg>'],{type:'image/svg+xml'}));
  await expect(new WardrobeBackup(db,'real').exportFile()).rejects.toThrow(/非内置插画/);
});

it('预览后发生图片编号冲突，批量写入不会留下半份备份', async () => {
  const { file, source } = await seed();
  const target = services();
  const backup = new WardrobeBackup(target.db,'real');
  await backup.preview(file);
  const conflict = (await source.wardrobe.list())[1].imageId;
  await target.db.media.add({id:conflict,blob:new Blob(['private'])});
  await expect(backup.restore(file)).rejects.toThrow();
  expect(await target.db.media.count()).toBe(1);
  expect(await target.db.state.count()).toBe(0);
  expect(await target.db.garments.count()).toBe(0);
});

it('备份不带已删除的归纳原文，恢复后重新归纳也不自动复活', async () => {
  const { source, backup } = await seed();
  const { inspiration, preferences } = source;
  await inspiration.create({name:'配色',analysis:'我喜欢浅色。',tags:[]}, illustration('top','白色'));
  await preferences.reconcileInspirationSummaries(summarizeInspirations(await inspiration.list()));
  const [item] = await preferences.listActive('inspiration');
  await preferences.edit(item.id,{content:'private-removed'},item.revision);
  await preferences.remove(item.id);
  const file = await backup.exportFile();
  const text = await file.text();
  expect(text).not.toContain('private-removed');
  expect(text).not.toContain(item.id);
  const target = services();
  await new WardrobeBackup(target.db,'real').restore(file);
  await target.preferences.reconcileInspirationSummaries(summarizeInspirations(await target.inspiration.list()));
  expect(await target.preferences.listActive('inspiration')).toEqual([]);
  expect(await target.preferences.listActive('feedback')).toHaveLength(1);
});

it('未通过尺寸校验的单张图片不能形成看似成功的备份', async () => {
  const { db, wardrobe } = services();
  const blob = new Blob([new Uint8Array(12 * 1024 * 1024 + 1)],{type:'image/jpeg'});
  await wardrobe.add(garment('超大图','top'),blob);
  await expect(new WardrobeBackup(db,'real').exportFile()).rejects.toThrow(/大小/);
});

it('小体积大尺寸的灵感不能入库或覆盖正常旧图，保留可备份的数据',async () => {
  const { source,backup } = await seed();
  const [item] = await source.inspiration.list();
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap',vi.fn().mockResolvedValue({width:8064,height:6048,close}));
  try {
    const blob = new Blob([readFileSync('tests/fixtures/synthetic-shirt.jpg')],{type:'image/jpeg'});
    await expect(source.inspiration.create({name:'超大图片',analysis:'比例',tags:[]},blob)).rejects.toThrow(/4800 万/);
    await expect(source.inspiration.update(item.id,{name:'换图'},item.revision,blob)).rejects.toThrow(/4800 万/);
    expect(close).toHaveBeenCalledTimes(2);
    expect(await source.inspiration.list()).toEqual([item]);
  } finally { vi.unstubAllGlobals(); }
  expect((await backup.preview(await backup.exportFile())).inspirations).toBe(1);
});

it('不允许恢复的旧备份自动开启本机已关闭的穿着记忆',async()=>{
  const {file} = await seed();
  const {db} = services();
  const log = new WearLog(db);
  await log.setRotation('off');
  const restore = new WardrobeBackup(db,'real');
  expect((await restore.preview(file)).rotation).toBe('rediscover');
  await restore.restore(file);
  expect(await log.rotation()).toBe('off');
  expect(await db.wearEntries.count()).toBe(3);
});
