import 'fake-indexeddb/auto';
import { afterEach, expect, it } from 'vitest';
import { cleanup, seedWardrobe, services } from '../round2/helpers';
import { WearLog } from '@/shared/infrastructure/wear-log';
import { displayedItems } from '@/modules/wear-log';
import { stateKeys } from '@/modules/session';
afterEach(cleanup);

async function setup() {
  const ctx = services();
  const ids = await seedWardrobe(ctx.wardrobe);
  const { session, db } = ctx;
  await session.saveSettingsDraft({ ...(await session.getSettingsDraft()), weather:false });
  const first = { garmentIds:[ids.T1,ids.B1,ids.S1], reason:'第一套' };
  const second = { garmentIds:[ids.T2,ids.B2,ids.S2], reason:'第二套' };
  const initial = await session.commitNewRound({ weather:null, result:first });
  const log = new WearLog(db);
  return { ...ctx, ids, first, second, initial, log };
}

it('只保存选定快照和实际穿着，另起一轮、换图后仍可查到，撤销后释放旧照片', async () => {
  const { initial, db, session, wardrobe, ids, log, second } = await setup();
  const planned = (await log.choose(initial.currentResultId))!;
  expect(planned.status).toBe('planned');
  const old = planned.choice.snapshots.find(g => g.id === ids.T1)!.imageId;
  await wardrobe.update(ids.T1, { name:'改名' }, undefined, { id:crypto.randomUUID(),blob:new Blob(['new']) });
  await session.commitNewRound({ weather:null, result:second });
  expect(await db.results.get(initial.currentResultId)).toBeUndefined();
  expect(await wardrobe.image(old)).toBeDefined();
  expect((await new WearLog(db).get())!.choice.snapshots.map(g => g.name)).toContain('T1');
  const changed = (await log.mark(planned, 'changed', { fromId:ids.S1,toId:ids.S2 }))!;
  expect(displayedItems(changed).map(g => g.id)).toEqual([ids.T1,ids.B1,ids.S2]);
  expect(changed.choice.garmentIds).toContain(ids.S1);
  await expect(log.mark(changed,'changed',{fromId:ids.S1,toId:ids.T2})).rejects.toThrow(/同类/);
  const skipped = (await log.mark(changed,'skipped'))!;
  expect(skipped.change).toBeUndefined();
  expect(await db.preferences.count()).toBe(0);
  await expect(log.undo(changed)).rejects.toThrow(/已.*变化/);
  await log.undo(skipped);
  expect(await log.get()).toBeUndefined();
  expect(await wardrobe.image(old)).toBeUndefined();
});

it('北京跨日、其他标签页和同日改选不会默默覆盖', async () => {
  const { initial, db, session, second } = await setup();
  let now = new Date('2026-12-28T15:59:59Z');
  const log = new WearLog(db, () => now);
  const first = (await log.choose(initial.currentResultId))!;
  expect(first.date).toBe('2026-12-28');
  const next = await session.commitNewRound({ weather:null, result:second });
  await expect(log.choose(next.currentResultId)).rejects.toThrow(/已.*变化/);
  const selected = (await log.choose(next.currentResultId, first))!;
  await expect(log.mark(first,'worn')).rejects.toThrow(/已.*变化/);
  now = new Date('2026-12-28T16:00:00Z');
  expect(await log.get()).toBeUndefined();
  await expect(log.choose(next.currentResultId,selected,first.date)).rejects.toThrow(/新的一天/);
  await log.mark(selected,'worn');
  expect((await log.recent())[0]).toMatchObject({ status:'worn',date:'2026-12-28' });
});

it('只对鞋保存备注，暂停单品不能被新选定', async () => {
  const { log, wardrobe, initial, ids } = await setup();
  await expect(log.setWalking(ids.B2,'rubs')).rejects.toThrow(/一双鞋/);
  await log.setWalking(ids.S1,'rubs');
  expect(await log.notes()).toEqual([{id:ids.S1,fit:'rubs'}]);
  await log.setWalking(ids.S1,null);
  expect(await log.notes()).toEqual([]);
  await wardrobe.pause(ids.S1,'2099-12-31');
  await expect(log.choose(initial.currentResultId)).rejects.toThrow(/暂停/);
});

it.each(['settings','feedbackDraft','round','garment','feedback'])('请求期间另一页更新 %s 时，新轮的写事务整体回滚', async field => {
  const { db, session, wardrobe, ids, initial, second } = await setup();
  const { guard } = await session.newRoundContext();
  if (field==='settings') await session.saveSettingsDraft({ ...(await session.getSettingsDraft()), memory:false });
  if (field==='round') await session.commitNewRound({weather:null,result:second});
  if (field==='garment') await wardrobe.update(ids.S2, {name:'另一双鞋'});
  if (field==='feedbackDraft') await session.saveFeedbackDraft({roundId:initial.roundId,resultId:initial.currentResultId,choice:'dislike',reason:'别清掉',scope:'once'});
  if (field==='feedback') await session.saveFeedback({expectedRoundId:initial.roundId,resultId:initial.currentResultId,choice:'like',reason:'新反馈',scope:'once'});
  const latest = await session.readRound();
  const savedSettings = await db.state.get(stateKeys.settingsDraft);
  await expect(session.commitNewRound({weather:null,result:second,guard})).rejects.toThrow(/修改/);
  expect(await session.readRound()).toEqual(latest);
  expect(await db.state.get(stateKeys.settingsDraft)).toEqual(savedSettings);
});

it('并发换搭只有第一个落库，本轮可回看此前组合', async () => {
  const { session, initial, first, second } = await setup();
  const { guard } = (await session.adjustmentContext())!;
  const commit = { expectedRoundId:initial.roundId,kind:'swap-outfit' as const,result:second,guard };
  await session.commitAdjustment(commit);
  await expect(session.commitAdjustment({...commit, result:first})).rejects.toThrow(/变化/);
  const after = (await session.adjustmentContext())!;
  expect(after.seen).toEqual(expect.arrayContaining([first.garmentIds,second.garmentIds]));
  expect(after.current?.garmentIds).toEqual(second.garmentIds);
});

it('新标签页刚刚添加的图片在旧页面保存失败时保留，旧页面不能清掉新图', async () => {
  const {session,db} = await setup();
  const before = await session.getSettingsDraft();
  const id = await session.addReferenceImage(new Blob(['new-reference']));
  await session.saveSettingsDraft({...before,preference:{...before.preference,enabled:true,imageIds:[id]}},before);
  await expect(session.saveSettingsDraft({...before,memory:false},before)).rejects.toThrow(/未覆盖/);
  expect((await session.getSettingsDraft()).preference.imageIds).toEqual([id]);
  expect(await db.media.get(id)).toBeDefined();
});

it('旧页面不能删除、改写或误提交新页面未提交的反馈', async () => {
  const { session,initial } = await setup();
  const draft = { roundId:initial.roundId, resultId:initial.currentResultId, scope:'once' as const,
    choice:'dislike' as const, reason:'换件上衣' };
  const first = await session.saveFeedbackDraft(draft,null);
  const latest = await session.saveFeedbackDraft({...draft, reason:'换件裤子'},first);
  await expect(session.clearFeedbackDraft(first)).rejects.toThrow(/反馈草稿/);
  await expect(session.saveFeedbackDraft(draft,first)).rejects.toThrow(/反馈草稿/);
  await expect(session.saveFeedback({expectedDraft:first,expectedRoundId:initial.roundId,
    resultId:draft.resultId,scope:draft.scope,choice:draft.choice,reason:draft.reason})).rejects.toThrow(/反馈草稿/);
  const view = await session.readRound();
  expect(view.feedbackDraft).toEqual(latest);
  expect(view.round?.feedback).toHaveLength(0);
  await session.clearFeedbackDraft(latest);
  expect((await session.readRound()).feedbackDraft).toBeUndefined();
});

it('生成后改了衣物种类不能用旧快照新选定',async () => {
  const { initial, wardrobe, log, ids } = await setup();
  await wardrobe.update(ids.S1,{category:'outerwear'});
  await expect(log.choose(initial.currentResultId)).rejects.toThrow(/更改类别/);
  expect(await log.get()).toBeUndefined();
});

it('参考图与草稿在同一事务提交，写入一半遇到缺图或另一页先写入时不残留图片', async () => {
  const { db,session } = await setup();
  const before = await session.getSettingsDraft();
  const reference = { id:'local-photo',blob:new Blob(['photo']) };
  const put = (imageIds:string[]) => session.saveSettingsDraft({
    ...before, preference:{...before.preference,enabled:true,imageIds}
  },before,reference);
  await expect(put([reference.id,'not-found'])).rejects.toThrow(/参考图不存在/);
  expect(await db.media.get(reference.id)).toBeUndefined();
  expect(await session.getSettingsDraft()).toEqual(before);
  await session.saveSettingsDraft({...before,memory:false},before);
  await expect(put([reference.id])).rejects.toThrow(/另一页/);
  expect(await db.media.get(reference.id)).toBeUndefined();
  const next = await session.getSettingsDraft();
  await session.saveSettingsDraft({...next,preference:{...next.preference,enabled:true,imageIds:[reference.id]}},next,reference);
  expect(await (await db.media.get(reference.id))?.blob.text()).toBe('photo');
  const last = await session.getSettingsDraft();
  await session.saveSettingsDraft(next,last);
  expect(await db.media.get(reference.id)).toBeUndefined();
});
