import { beijingDate } from '@/shared/domain/beijing-date';
import { isCandidate } from '@/modules/wardrobe';
import { outfitResultSchema, snapshotOf } from '@/modules/session';
import { daySchema, savedImages, type Change, type WearDay, type WearStatus } from '@/modules/wear-log';
import { walkingSchema, type WalkingNote } from '@/modules/recommendation/choices';
import { releaseImages, imageTables, type WearWiseDatabase } from './database';

export const dayPrefix = 'wear.day.';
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

  private async replace(date: string, expected: WearDay | undefined, create: () => Promise<WearDay | undefined>) {
    return this.db.transaction('rw', imageTables(this.db), async () => {
      const before = await this.get(date);
      if (before?.id !== expected?.id || before?.revision !== expected?.revision) {
        throw new Error('这一天的记录已经变化，请刷新后查看。');
      }
      const next = await create();
      const key = dayPrefix + date;
      if (next) {
        const value = daySchema.parse(next);
        for (const id of savedImages(value)) if (!await this.db.media.get(id)) throw new Error('这套搭配的照片不完整，未修改原记录。');
        await this.db.state.put({ key, value });
      } else {
        await this.db.state.delete(key);
      }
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
      if (fit === null) return this.db.state.delete(key);
      const item = await this.db.garments.get(id);
      if (item?.category !== 'shoes' || item.deletedAt) throw new Error('请选择衣橱里的一双鞋。');
      await this.db.state.put({ key, value: walkingSchema.parse({ id, fit }) });
    });
  }
}
