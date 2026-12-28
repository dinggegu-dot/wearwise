import { z } from 'zod';
import { validateStoredPhoto } from '@/modules/media/browser-image-processor';
import { inspirationSchema } from '@/modules/inspiration';
import { summarizeInspirations } from '@/modules/inspiration/summaries';
import { preferenceSchema } from '@/modules/preferences';
import { garmentSchema, categories, type Media } from '@/modules/wardrobe';
import { nextWearRevision, modeSchema, rotationSetting } from '@/modules/wear-log/analysis';
import { daySchema, savedImages, confirmedEntries } from '@/modules/wear-log';
import { combinationKey, walkingSchema } from '@/modules/recommendation/choices';
import { illustration } from '@/modules/demo';
import { dayPrefix, walkPrefix } from './wear-log';
import { imageTables, type WearWiseDatabase } from './database';

// 文件布局为 4 字节清单长度、UTF-8 JSON 清单、顺序排列的原始图片。避免把照片转成巨大的 Base64 字符串。
const MB = 1024 * 1024;
const MAX_SIZE = 256 * MB;
const MAX_MANIFEST = 8 * MB;
const manifestSchema = z.object({
  format: z.literal('WearWise'), version: z.literal(1), mode: z.literal('real'),
  exportedAt: z.string().datetime(),
  garments: z.array(garmentSchema).max(3000),
  inspirations: z.array(inspirationSchema).max(3000),
  preferences: z.array(preferenceSchema).max(10000),
  days: z.array(daySchema).max(10000),
  rotation: modeSchema.optional(),
  notes: z.array(walkingSchema).max(3000),
  images: z.array(z.object({
    id: z.string().min(1).max(200),
    type: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']),
    size: z.number().int().positive().max(12 * MB),
    checksum: z.string().regex(/^[a-f0-9]{64}$/)
  }).strict()).max(12000)
}).strict();
type Manifest = z.infer<typeof manifestSchema>;

function imageIds(data: Pick<Manifest, 'garments' | 'inspirations' | 'preferences' | 'days'>) {
  return new Set([
    ...data.garments.map(g => g.imageId), ...data.inspirations.map(i => i.imageId),
    ...data.preferences.flatMap(p => p.feedback?.outfit.snapshots.map(g => g.imageId) ?? []),
    ...data.days.flatMap(savedImages)
  ]);
}
function unique(ids: string[]) {
  if (ids.some(id => !id.trim() || id.length > 200) || new Set(ids).size !== ids.length)
    throw new Error('备份中的编号重复或无效。');
  return new Set(ids);
}
function validated(value: unknown) {
  const parsed = manifestSchema.safeParse(value);
  if (!parsed.success) throw new Error('文件格式、版本或数据类型不符合真实衣橱备份。');
  const data = parsed.data;
  for (const items of [data.garments, data.inspirations, data.preferences, data.days, data.notes]) unique(items.map(g => g.id));
  unique(data.days.map(d => d.date));
  const inspirationIds = new Set(data.inspirations.map(i => i.id));
  const shoeIds = new Set(data.garments.filter(g => g.category === 'shoes').map(g => g.id));
  if (data.garments.some(g => g.sourceType === 'demo' || g.deletedAt) || data.notes.some(n => !shoeIds.has(n.id)))
    throw new Error('发现示例衣物、已删除的衣物或无对应鞋履的备注。');
  for (const p of data.preferences) {
    if (p.state !== 'active') throw new Error('备份不应包含已删除的偏好。');
    if (p.inspiration?.sourceIds.some(id => !inspirationIds.has(id))) throw new Error('备份中有缺失的灵感来源。');
    const outfit = p.feedback?.outfit;
    if (outfit && (unique(outfit.garmentIds).size !== outfit.snapshots.length ||
      combinationKey(outfit.garmentIds) !== combinationKey(outfit.snapshots.map(s => s.id))))
      throw new Error('反馈中的穿搭快照不完整。');
  }
  const images = unique(data.images.map(i => i.id));
  const expected = imageIds(data);
  if (images.size !== expected.size || [...expected].some(id => !images.has(id))) throw new Error('备份中的图片与记录未能一一对应。');
  return data;
}

async function checksum(blob: Blob) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function checkImage(blob: Blob) {
  if (blob.size > 12 * MB || blob.size < 12) throw new Error('图片大小不符合要求。');
  if (blob.type === 'image/svg+xml') {
    // 手工录入仅允许应用内的固定插画。逐字核对结构，只允许六位十六进制填色。
    if (blob.size > 4096) throw new Error('备份包含非内置插画。');
    const text = await blob.text();
    const normalized = text.replace(/(\/><path d="[^"]+" fill=")#[0-9a-f]{6}/, '$1#ffffff');
    for (const slot of categories) if (normalized === await illustration(slot, '白色').text()) return;
    throw new Error('备份包含非内置插画。');
  }
  await validateStoredPhoto(blob);
}

function summary(data: Manifest) {
  return { exportedAt: data.exportedAt, rotation:data.rotation, garments: data.garments.length, inspirations: data.inspirations.length,
    preferences: data.preferences.filter(p => p.state === 'active').length, days: data.days.length, notes: data.notes.length };
}
export type BackupSummary = ReturnType<typeof summary>;

export class WardrobeBackup {
  constructor(private db: WearWiseDatabase, private mode: 'real' | 'demo') {}
  private requireReal() {
    if (this.mode !== 'real') throw new Error('请在真实衣橱中使用备份和恢复。');
  }

  async exportFile() {
    this.requireReal();
    const { records, media } = await this.db.transaction('r', imageTables(this.db), async () => {
      const garments = (await this.db.garments.toArray()).filter(g => !g.deletedAt);
      const inspirations = await this.db.inspirations.toArray();
      const preferences = (await this.db.preferences.toArray()).filter(p => p.state === 'active');
      const days = (await this.db.state.where('key').startsWith(dayPrefix).toArray()).map(row => daySchema.parse(row.value));
      const shoes = new Set(garments.filter(g => g.category === 'shoes').map(g => g.id));
      const notes = (await this.db.state.where('key').startsWith(walkPrefix).toArray())
        .map(row => walkingSchema.parse(row.value)).filter(n => shoes.has(n.id));
      const rotation = (await this.db.state.get(rotationSetting))?.value;
      const records = { garments, inspirations, preferences, days, notes, ...(rotation && typeof rotation === 'string' ? {rotation:modeSchema.parse(rotation)} : {}) };
      const media = await this.db.media.bulkGet([...imageIds(records)]);
      return { records, media };
    });
    const images = [];
    const parts: Blob[] = [];
    let total = 0;
    for (const item of media) {
      if (!item) throw new Error('本机有图片缺失，未生成不完整备份。');
      const { id, blob } = item;
      total += blob.size;
      if (total > MAX_SIZE) throw new Error('本次备份超过 256 MB。');
      try { await checkImage(blob); } catch (e) {
        const item = [...records.inspirations, ...records.garments].find(r => r.imageId === id);
        throw new Error((item ? '「' + item.name + '」' : '历史快照') + '的' + (e instanceof Error ? e.message : '图片无法读取。'));
      }
      images.push({ id, type:blob.type, size:blob.size, checksum:await checksum(blob) });
      parts.push(blob);
    }
    const manifest = validated({ format:'WearWise', version:1, mode:'real', exportedAt:new Date().toISOString(), ...records, images });
    const header = new TextEncoder().encode(JSON.stringify(manifest));
    if (header.length > MAX_MANIFEST || header.length + total + 4 > MAX_SIZE) throw new Error('备份内容超出单文件上限。');
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, header.length);
    return new Blob([length.buffer, header, ...parts], { type:'application/octet-stream' });
  }

  private async read(file: Blob) {
    this.requireReal();
    if (file.size > MAX_SIZE || file.size < 4) throw new Error('请选择不超过 256 MB 的 .wearwise 文件。');
    const length = new DataView(await file.slice(0,4).arrayBuffer()).getUint32(0);
    if (length > MAX_MANIFEST || length + 4 > file.size) throw new Error('备份清单已损坏。');
    let manifest: unknown;
    try { manifest = JSON.parse(await file.slice(4, length + 4).text()); } catch { throw new Error('无法读取备份清单。'); }
    const data = validated(manifest);
    let offset = length + 4;
    const media: Media[] = [];
    for (const img of data.images) {
      const blob = file.slice(offset, offset + img.size, img.type);
      if (blob.size !== img.size || await checksum(blob) !== img.checksum) throw new Error('图片内容缺失或已损坏。');
      await checkImage(blob);
      media.push({ id:img.id, blob });
      offset += img.size;
    }
    if (offset !== file.size) throw new Error('备份中有无法识别的附加内容。');
    return { data, media };
  }

  async preview(file: Blob) { return summary((await this.read(file)).data); }

  async restore(file: Blob) {
    // 复核原始文件，所有异步解码都在事务外完成。只在空库添加，任何冲突回滚全批。
    const { data, media } = await this.read(file);
    const db = this.db;
    await db.transaction('rw', [...imageTables(db), db.wearEntries, db.meta, db.feedback], async () => {
      for (const table of [db.garments, db.inspirations, db.preferences, db.results, db.feedback, db.outfits, db.wearEntries])
        if (await table.count()) throw new Error('这里已有衣橱或历史数据。请在空的浏览器资料中恢复，现有数据未改动。');
      if (await db.state.where('key').startsWith('wear.').count()) throw new Error('已有穿着记录，恢复已停止。');
      await db.media.bulkAdd(media);
      await db.garments.bulkAdd(data.garments);
      await db.inspirations.bulkAdd(data.inspirations);
      await db.preferences.bulkAdd(data.preferences);
      // 未在有效偏好里的归纳不应因恢复后重新打开灵感页而复活。
      // 只用仍保存的灵感推导删除标记，备份绝不携带已删除条目的原文和旧来源。
      const activeKeys = new Set(data.preferences.map(p => p.inspiration?.key));
      const skipped = summarizeInspirations(data.inspirations).filter(c => !activeKeys.has(c.key));
      await db.preferences.bulkAdd(skipped.map(({key,sourceIds}) => preferenceSchema.parse({
        id:crypto.randomUUID(), group:'inspiration', content:'已移除', state:'deleted', userEdited:false,
        inspiration:{key,sourceIds}, revision:1, createdAt:data.exportedAt, updatedAt:data.exportedAt
      })));
      await db.state.bulkAdd([
        ...data.days.map(value => ({ key:dayPrefix + value.date, value })),
        ...data.notes.map(value => ({ key:walkPrefix + value.id, value }))
      ]);
      await db.wearEntries.bulkAdd(data.days.flatMap(confirmedEntries));
      await db.state.put(nextWearRevision());
      // 不能用备份里的开启状态覆盖本机已作出的退出选择。
      if (data.rotation && (await db.state.get(rotationSetting))?.value !== 'off')
        await db.state.put({ key:rotationSetting, value:data.rotation });
      const version = await db.meta.get('wardrobeRevision');
      await db.meta.put({ key:'wardrobeRevision', value:Number(version?.value ?? 0) + 1 });
    });
    return summary(data);
  }
}
