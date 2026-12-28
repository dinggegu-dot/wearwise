import { beijingDate, isDateOnly } from '@/shared/domain/beijing-date';
import { isCandidate, type Garment } from '@/modules/wardrobe';
import { outfitResultSchema, snapshotOf } from '@/modules/session';
import { liveQuery } from 'dexie';
import { nextWearRevision, asProfile, modeSchema, rotationSetting, summarizeWear, type RotationMode } from '@/modules/wear-log/analysis';
import { completeOutfit } from '@/modules/recommendation/choices';
import { daySchema, dayPrefix, confirmedEntries, outfitsFromHistory, savedImages, type Change, type WearDay, type WearStatus } from '@/modules/wear-log';
import { walkingSchema, type WalkingNote } from '@/modules/recommendation/choices';
import { releaseImages, imageTables, type WearWiseDatabase } from './database';

export { dayPrefix };
export const walkPrefix = 'wear.walk.';

/** 与轮次分开保存，不存提示词、参考图、偏好或天气。旧照片在最后一处引用移除后才释放。 */
export class WearLog {
  constructor(private db: WearWiseDatabase, private clock = () => new Date()) {}

  async get(date = beijingDate(this.clock())) {
    const row = await this.db.state.get(dayPrefix + date);
    return row && daySchema.parse(row.value);
  }

  async recent(limit = 30) {
    const rows = await this.db.state.where('key').startsWith(dayPrefix).reverse().limit(limit).toArray();
    return rows.map(row => daySchema.parse(row.value));
  }

  async rotation() {
    const setting = await this.db.state.get(rotationSetting);
    return modeSchema.parse(setting?.value ?? 'balanced');
  }

  async setRotation(value: RotationMode) {
    await this.db.transaction('rw',this.db.state,async () => {
      await this.db.state.bulkPut([{ key:rotationSetting, value:modeSchema.parse(value) },nextWearRevision()]);
    });
  }

  private async stats(garments:Garment[], today:string) {
    const entries = await this.db.wearEntries.where('date').belowOrEqual(today).toArray();
    return summarizeWear(garments,entries,today);
  }

  async profile(candidates:Garment[]) {
    return this.db.transaction('r',this.db.state,this.db.wearEntries,async () => {
      const mode = await this.rotation();
      if (mode === 'off') return;
      return asProfile(await this.stats(candidates,beijingDate(this.clock())),mode);
    });
  }

  async overview() {
    return this.db.transaction('r',this.db.state,this.db.garments,this.db.wearEntries,async () => {
      const today = beijingDate(this.clock());
      const garments = (await this.db.garments.toArray()).filter(g => !g.deletedAt);
      const summary = await this.stats(garments,today);
      const quarantined = await this.db.state.where('key').startsWith('wear.quarantine.').count();
      return { ...summary, today, garments, quarantined, mode:await this.rotation(), recent:await this.recent(30) };
    });
  }

  watch() { return liveQuery(() => this.overview()); }

  /** 确认框关闭后，在写入同一事务核验来源和当前单品。write 仅执行本库的实穿或草稿写入。 */
  async commitFitting(selected:Garment[], source:{date:string;key:string}|undefined, write:()=>Promise<void | WearDay | undefined>) {
    return this.db.transaction('rw',[...imageTables(this.db),this.db.wearEntries],async()=>{
      const now=this.clock();
      const items=await this.db.garments.bulkGet(selected.map(g=>g.id));
      if (!selected.length || items.some((g,i)=>!g || !isCandidate(g,now) ||
        g.revision!==selected[i].revision || g.category!==selected[i].category))
        throw new Error('衣橱有变化，请确认后重新选择。');
      if (source) {
        const day=await this.get(source.date);
        const slots=selected.map(g=>g.category);
        const matching=day && outfitsFromHistory([day],beijingDate(now),selected,slots)[0];
        if (matching?.key!==source.key) throw new Error('这条实穿记录已更改，请重新选一套。');
      }
      await write();
    });
  }

  /** 补录完整搭配。核验上次读取的日记版本及衣物修订号，避免两个标签页互相覆盖。 */
  async record(date:string, selected:Pick<Garment,'id'|'revision'>[], expected?:WearDay) {
    const now = this.clock();
    if (!isDateOnly(date) || date > beijingDate(now) || date < '1900-01-01') throw new Error('请选今天或以前的有效日期。');
    if (selected.length < 2 || selected.length > 4 || new Set(selected.map(g=>g.id)).size !== selected.length)
      throw new Error('请选一套完整衣物，每个位置只选一件。');
    return this.replace(date,expected, async () => {
      const ids = selected.map(g=>g.id);
      const garments = await this.db.garments.bulkGet(ids);
      if (garments.some((g,index) => !g || g.revision !== selected[index].revision || !isCandidate(g,now)))
        throw new Error('所选单品已变化或不可用，请重新选择。');
      const snapshots = (garments as Garment[]).map(snapshotOf);
      if (!completeOutfit(snapshots)) throw new Error('请选上衣和下装，或一条连衣裙，再配一双鞋。');
      return {
        id:expected?.id ?? crypto.randomUUID(), date, status:'worn',
        choice:{ resultId:crypto.randomUUID(), garmentIds:ids, snapshots },
        revision:(expected?.revision ?? 0)+1, updatedAt:now.toISOString()
      };
    });
  }

  private async replace(date: string, expected: WearDay | undefined, create: () => Promise<WearDay | undefined>) {
    return this.db.transaction('rw', [...imageTables(this.db),this.db.wearEntries], async () => {
      const before = await this.get(date);
      if ((expected && date !== expected.date) || before?.id !== expected?.id || before?.revision !== expected?.revision) {
        throw new Error('这一天的记录已经变化，请刷新后查看。');
      }
      const next = await create();
      const key = dayPrefix + date;
      await this.db.wearEntries.where('date').equals(date).delete();
      if (next) {
        const value = daySchema.parse(next);
        for (const id of savedImages(value)) if (!await this.db.media.get(id)) throw new Error('这套搭配的照片不完整，未修改原记录。');
        await this.db.state.put({ key, value });
        await this.db.wearEntries.bulkAdd(confirmedEntries(value));
      } else {
        await this.db.state.delete(key);
      }
      await this.db.state.put(nextWearRevision());
      if (before) await releaseImages(this.db,savedImages(before));
      return next;
    });
  }

  async choose(resultId: string, expected?: WearDay, date = beijingDate(this.clock())) {
    const now = this.clock();
    if (date !== beijingDate(now)) throw new Error('已到新的一天，请刷新后为今天选定。');
    return this.replace(date, expected, async () => {
      const raw = await this.db.results.get(resultId);
      if (!raw) throw new Error('搭配已更新，请刷新后重新选择。');
      const { garmentIds, snapshots } = outfitResultSchema.parse(raw);
      const garments = await this.db.garments.bulkGet(garmentIds);
      if (garments.some(g => !isCandidate(g, now) || !snapshots.some(s => s.id === g?.id && s.imageId === g.imageId && s.category === g.category))) {
        throw new Error('有单品已暂停、删除、换图或更改类别，请先换掉这件再选定。');
      }
      return {
        id: crypto.randomUUID(), date, choice: { resultId, garmentIds, snapshots },
        status: 'planned', revision: 1, updatedAt: now.toISOString()
      };
    });
  }

  async mark(day: WearDay, status: WearStatus, swap?: Change) {
    const now = this.clock();
    return this.replace(day.date, day, async () => {
      const stored = (await this.get(day.date))!;
      const next: WearDay = { ...stored, status, revision: stored.revision + 1, updatedAt: now.toISOString() };
      delete next.change;
      if (status === 'changed') {
        const to = swap && await this.db.garments.get(swap.toId);
        const from = stored.choice.snapshots.find(s => s.id === swap?.fromId);
        if (!from || !to || !isCandidate(to, now) || from.category !== to.category || from.id === to.id)
          throw new Error('请选择另一件同类的可用单品。');
        next.change = { fromId: from.id, to: snapshotOf(to) };
      }
      return next;
    });
  }

  async undo(day: WearDay) {
    return this.replace(day.date, day, async () => undefined);
  }

  async notes() {
    const rows = await this.db.state.where('key').startsWith(walkPrefix).toArray();
    return rows.map(row => walkingSchema.parse(row.value));
  }

  async setWalking(id: string, fit: WalkingNote['fit'] | null) {
    await this.db.transaction('rw', this.db.state, this.db.garments, async () => {
      const key = walkPrefix + id;
      await this.db.state.put(nextWearRevision());
      if (fit === null) return this.db.state.delete(key);
      const item = await this.db.garments.get(id);
      if (item?.category !== 'shoes' || item.deletedAt) throw new Error('请选择衣橱里的一双鞋。');
      await this.db.state.put({ key, value: walkingSchema.parse({ id, fit }) });
    });
  }
}
