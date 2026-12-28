import { dayPrefix, daySchema, confirmedEntries } from '@/modules/wear-log';
import { nextWearRevision, type WearEntry } from '@/modules/wear-log/analysis';
import Dexie, { type Table, type Transaction } from 'dexie';
import { garmentSchema, UNCERTAIN, type Garment, type GarmentPatch, type Media, type Pause, type WardrobeRepository, type MediaRepository } from '@/modules/wardrobe';
import type { Feedback, FeedbackChoice, FeedbackRepository } from '@/modules/feedback';
import type { ActiveBatch, OutfitRecord, RecommendationStore } from '@/modules/recommendation/service';
import type { Inspiration } from '@/modules/inspiration';
import type { Preference } from '@/modules/preferences';
import type { OutfitResult } from '@/modules/session/schema';
import { illustration, type DemoSeedPayload } from '@/modules/demo';
import { DexieUnitOfWork, isDemoDatabase } from '@/shared/infrastructure/unit-of-work';
import { beijingDate, beijingMidnight } from '@/shared/domain/beijing-date';
import { MAX_NOTE_LENGTH, MAX_OTHER_NOTES, MAX_TAGS, mapTag, resolveTags } from '@/shared/domain/tags';
import { stateKeys } from '@/modules/session/schema';

export interface StateRecord { key: string; value: unknown }

/**
 * IndexedDB schema 历史：
 * v1 衣物/图片/旧反馈/旧推荐；v2 增加 meta、推荐批次与修订号；
 * v3（第 2 轮）衣物增加版型/描述/暂停/软删除，去掉上传原图；新增灵感、长期偏好、搭配结果与推荐过程状态。
 * v4（标签投票）衣物风格改为固定词表 + “其他”说明，新增场景标签；推荐页本次喜好增加风格标签，本次场景分为固定选项与自填。
 * v5 从原始日记派生按单品、日期的实穿索引。计划和跳过不入索引，原快照原样保留。
 */
export class WearWiseDatabase extends Dexie {
  garments!: Table<Garment, string>;
  media!: Table<Media, string>;
  feedback!: Table<Feedback, string>;
  outfits!: Table<OutfitRecord | { id: string; garmentIds: string[]; createdAt: string; recordVersion?: 1 }, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  inspirations!: Table<Inspiration, string>;
  preferences!: Table<Preference, string>;
  results!: Table<OutfitResult, string>;
  state!: Table<StateRecord, string>;
  wearEntries!: Table<WearEntry,[string,string]>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ garments: 'id, category', media: 'id', feedback: 'outfitId', outfits: 'id, createdAt' });
    this.version(2).stores({ garments: 'id, category', media: 'id', feedback: 'outfitId', outfits: 'id, batchId, createdAt', meta: 'key' }).upgrade(async tx => {
      await tx.table('garments').toCollection().modify(item => { item.revision ??= 1; });
      await tx.table('outfits').toCollection().modify(item => { item.recordVersion ??= 1; });
    });
    this.version(3).stores({
      garments: 'id, category', media: 'id', feedback: 'outfitId', outfits: 'id, batchId, createdAt', meta: 'key',
      inspirations: 'id, createdAt', preferences: 'id, group', results: 'id, surface, roundId', state: 'key'
    }).upgrade(migrateToV3);
    this.version(4).stores({
      garments: 'id, category', media: 'id', feedback: 'outfitId', outfits: 'id, batchId, createdAt', meta: 'key',
      inspirations: 'id, createdAt', preferences: 'id, group', results: 'id, surface, roundId', state: 'key'
    }).upgrade(migrateToV4);
    this.version(5).stores({ wearEntries: '[garmentId+date], date, garmentId' }).upgrade(async tx => {
      const rows = await tx.table('state').where('key').startsWith(dayPrefix).toArray();
      const entries:WearEntry[] = [];
      for (const row of rows) {
        const parsed = daySchema.safeParse(row.value);
        if (parsed.success && row.key === dayPrefix + parsed.data.date) {
          entries.push(...confirmedEntries(parsed.data));
        } else {
          // 留存原始值及原键，避免一个损坏的日记阻断全库读取和备份。
          await tx.table('state').add({key:'wear.quarantine.'+crypto.randomUUID(),value:row});
          await tx.table('state').delete(row.key);
        }
      }
      await tx.table('wearEntries').bulkAdd(entries);
    });
  }
}

type LegacyGarment = Record<string, unknown> & { imageId?: string; sourceImageId?: string; updatedAt?: string };
/** 将 v2 衣物记录改写为 v3 结构。不删除任何衣物。 */
export function upgradeGarmentRecord(item: LegacyGarment, now = new Date()) {
  const since = typeof item.updatedAt === 'string' ? item.updatedAt : now.toISOString();
  let pause: Pause | undefined;
  if (item.excludedPermanently === true) pause = { since, resumeOn: null };
  else if (typeof item.excludedUntil === 'string' && Date.parse(item.excludedUntil) > now.getTime()) {
    // 旧语义：到 excludedUntil 时刻恢复。新语义按北京日期 00:00 恢复，取不早于原时刻的那一天。
    const day = beijingDate(item.excludedUntil);
    const resumeOn = beijingMidnight(day).getTime() >= Date.parse(item.excludedUntil) ? day : beijingDate(beijingMidnight(day).getTime() + 86_400_000);
    pause = { since, resumeOn };
  }
  if (item.status === 'archived') item.deletedAt ??= since;
  if (pause) item.pause = pause;
  item.fit ??= UNCERTAIN;
  item.description ??= '';
  item.revision ??= 1;
  for (const key of ['excludedPermanently', 'excludedUntil', 'status', 'sourceImageId']) delete item[key];
  return item;
}

async function migrateToV3(tx: Transaction) {
  const sourceImages = new Set<string>();
  await tx.table('garments').toCollection().modify((item: LegacyGarment) => {
    if (typeof item.sourceImageId === 'string') sourceImages.add(item.sourceImageId);
    upgradeGarmentRecord(item);
  });
  // 旧推荐快照也换成新结构，旧页面继续可读；快照中的图片引用保持不变。
  await tx.table('outfits').toCollection().modify((item: { recordVersion?: number; garmentSnapshots?: LegacyGarment[] }) => {
    if (item.recordVersion === 2 && Array.isArray(item.garmentSnapshots)) item.garmentSnapshots = item.garmentSnapshots.map(s => upgradeGarmentRecord({ ...s }));
  });
  // 新规则只保留白底图：清理旧版上传原图，但仍被引用的图片不删。
  const used = new Set<string>();
  for (const g of await tx.table('garments').toArray()) used.add(g.imageId);
  for (const o of await tx.table('outfits').toArray()) for (const s of o.garmentSnapshots ?? []) used.add(s.imageId);
  for (const id of sourceImages) if (!used.has(id)) await tx.table('media').delete(id);
}

/**
 * 将 v3 衣物标签改写为 v4 结构。不删除任何衣物，也不丢弃旧标签原文：
 * 能映射到固定词表的转为固定值，映射不到的进入“其他”并保留原文，“不确定”类的词丢弃，缺字段补为空。
 * 第 5 轮兼容层在 v3 中已写入的四个字段（如 ['简约风','其他'] + ['Y2K']）原样保留，不降格。
 * 超长的旧文字截到 30 字，超量的截到上限，保证迁移后的记录都能通过校验。
 */
export function upgradeGarmentTags(item: Record<string, unknown>) {
  const words = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  for (const kind of ['style', 'scene'] as const) {
    const resolved = resolveTags(kind, words(item[`${kind}Tags`]), words(item[`${kind}Other`]));
    const other = [...new Set(resolved.other.map(s => s.slice(0, MAX_NOTE_LENGTH)))].slice(0, MAX_OTHER_NOTES);
    const fixed = resolved.tags.filter(t => t !== '其他').slice(0, MAX_TAGS - (other.length ? 1 : 0));
    item[`${kind}Tags`] = other.length ? [...fixed, '其他'] : fixed;
    item[`${kind}Other`] = other;
  }
  return item;
}

type LegacyScene = string | null | undefined | { selected?: unknown; custom?: unknown; value?: unknown; enabled?: unknown };
/** 旧本次场景（一个字符串）拆成固定选项与自填：能对应固定场景的放入 selected，否则原文保留为自填。 */
export function upgradeScene(value: LegacyScene) {
  if (value && typeof value === 'object' && 'selected' in value) return value;
  const text = (typeof value === 'string' ? value : typeof value?.value === 'string' ? value.value : '').trim();
  const selected = mapTag('scene', text) ?? null;
  return { selected, custom: selected ? '' : text };
}
type Pref = { styleTags?: unknown } | null | undefined;
const withStyleTags = (p: Pref) => p ? { ...p, styleTags: Array.isArray(p.styleTags) ? p.styleTags : [] } : p;

async function migrateToV4(tx: Transaction) {
  await tx.table('garments').toCollection().modify((item: Record<string, unknown>) => { upgradeGarmentTags(item); });
  // 推荐页草稿与本轮已应用条件：旧场景字符串拆分，本次喜好补空标签。
  const state = tx.table('state');
  const draft = await state.get(stateKeys.settingsDraft) as { key: string; value: { preference?: Pref; scene?: LegacyScene & { enabled?: boolean } } } | undefined;
  if (draft?.value) {
    const scene = draft.value.scene;
    const enabled = typeof scene === 'object' && scene !== null && typeof scene.enabled === 'boolean' ? scene.enabled : false;
    await state.put({ key: draft.key, value: { ...draft.value, preference: withStyleTags(draft.value.preference), scene: { enabled, ...upgradeScene(scene) } } });
  }
  const round = await state.get(stateKeys.round) as { key: string; value: { applied?: { preference?: Pref; scene?: LegacyScene } } } | undefined;
  if (round?.value?.applied) {
    const applied = round.value.applied;
    const scene = applied.scene == null || applied.scene === '' ? null : upgradeScene(applied.scene);
    await state.put({ key: round.key, value: { ...round.value, applied: { ...applied, preference: withStyleTags(applied.preference), scene } } });
  }
  // 搭配快照（新旧结果、永久反馈）只用于展示：标签保留当时原文，缺少的场景字段由读取时按空补齐，不在此改写。
}

/** 清理旧轮次时，一批图片只扫描一次引用。须在 imageTables 事务内执行。 */
async function checkImageReferences(db: WearWiseDatabase, ids: Iterable<string>, removeUnused: boolean) {
  const unused = new Set(ids);
  if (unused.size) for (const g of await db.garments.toArray()) unused.delete(g.imageId);
  if (unused.size) for (const i of await db.inspirations.toArray()) unused.delete(i.imageId);
  if (unused.size) for (const o of await db.outfits.toArray()) {
    if ('garmentSnapshots' in o) for (const s of o.garmentSnapshots) unused.delete(s.imageId);
  }
  if (unused.size) for (const r of await db.results.toArray()) {
    for (const s of r.snapshots) unused.delete(s.imageId);
  }
  if (unused.size) for (const p of await db.preferences.toArray()) {
    for (const s of p.feedback?.outfit.snapshots ?? []) unused.delete(s.imageId);
  }
  if (unused.size) for (const record of await db.state.toArray()) {
    if (record.key.startsWith(dayPrefix) || record.key.startsWith('wear.quarantine.')) {
      const raw = record.key.startsWith(dayPrefix) ? record.value : (record.value as StateRecord)?.value;
      const day = raw as Partial<import('@/modules/wear-log').WearDay> | undefined;
      if (Array.isArray(day?.choice?.snapshots)) for (const item of day.choice.snapshots) unused.delete(item?.imageId);
      if (day?.change?.to) unused.delete(day.change.to.imageId);
      continue;
    }
    const value = record.value as { imageIds?: unknown; preference?: { imageIds?: unknown } | null; applied?: { preference?: { imageIds?: unknown } | null } };
    for (const list of [value?.imageIds, value?.preference?.imageIds, value?.applied?.preference?.imageIds]) {
      if (Array.isArray(list)) for (const id of list) unused.delete(id);
    }
  }
  if (removeUnused && unused.size) await db.media.bulkDelete([...unused]);
  return unused.size === 0;
}
export function imageInUse(db: WearWiseDatabase, id: string) {
  return checkImageReferences(db,[id],false);
}
export function releaseImages(db: WearWiseDatabase, ids: Iterable<string>) {
  return checkImageReferences(db,ids,true);
}
export const imageTables = (db: WearWiseDatabase) => [db.garments, db.media, db.inspirations, db.outfits, db.results, db.preferences, db.state];

const bumpRevision = async (tx: Parameters<Parameters<DexieUnitOfWork['write']>[1]>[0]) => {
  const old = await tx.meta.get('wardrobeRevision'); await tx.meta.put({ key: 'wardrobeRevision', value: Number(old?.value ?? 0) + 1 });
};

export class DexieWardrobeRepository implements WardrobeRepository {
  private readonly uow: DexieUnitOfWork;
  constructor(private readonly db: WearWiseDatabase) { this.uow = new DexieUnitOfWork(db); }
  async list() { return (await this.db.garments.toArray()).map(g => garmentSchema.parse(g)).filter(g => !g.deletedAt); }
  async get(id: string) { const item = await this.db.garments.get(id); return item ? garmentSchema.parse(item) : undefined; }
  async createOnce(input: Garment, media: Media) {
    const garment = garmentSchema.parse(input);
    return this.uow.write('wardrobe', async tx => {
      const existing = await tx.garments.get(garment.id); if (existing) return existing;
      if (media.id !== garment.imageId || !(media.blob instanceof Blob)) throw new Error('图片数据无效');
      await tx.media.add(media); await tx.garments.add(garment);
      await bumpRevision(tx);
      return garment;
    });
  }
  async update(id: string, expectedRevision: number, patch: GarmentPatch, media?: Media) {
    return this.uow.write('wardrobe', async tx => {
      const previous = await tx.garments.get(id); if (!previous || previous.deletedAt) throw new Error('衣物不存在，请刷新后重试');
      if (previous.revision !== expectedRevision) throw new Error('衣物已被修改，请刷新后重试');
      if (media && !(media.blob instanceof Blob)) throw new Error('图片数据无效');
      const next = garmentSchema.parse({ ...previous, ...patch, imageId: media?.id ?? previous.imageId, revision: previous.revision + 1, updatedAt: new Date().toISOString() });
      if (media) await tx.media.add(media);
      await tx.garments.put(next);
      // 旧白底图若仍被旧搭配快照引用则保留。
      if (media && !await tx.media.inUse(previous.imageId)) await tx.media.remove(previous.imageId);
      await bumpRevision(tx); return next;
    });
  }
  async setPause(id: string, expectedRevision: number, pause: Pause | undefined) {
    return this.uow.write('wardrobe', async tx => {
      const previous = await tx.garments.get(id); if (!previous || previous.deletedAt) throw new Error('衣物不存在，请刷新后重试');
      if (previous.revision !== expectedRevision) throw new Error('衣物已被修改，请刷新后重试');
      const { pause: _old, ...rest } = previous;
      const next = garmentSchema.parse({ ...rest, ...(pause ? { pause } : {}), revision: previous.revision + 1, updatedAt: new Date().toISOString() });
      await tx.garments.put(next); await bumpRevision(tx); return next;
    });
  }
  async save(input: Garment, media?: Media) {
    const garment = garmentSchema.parse(input);
    await this.uow.write('wardrobe', async tx => {
      const previous = await tx.garments.get(garment.id);
      if (media) { if (media.id !== garment.imageId || !(media.blob instanceof Blob)) throw new Error('图片数据无效'); await tx.media.put(media); }
      if (!await tx.media.get(garment.imageId)) throw new Error('图片不存在');
      await tx.garments.put(garment); await bumpRevision(tx);
      if (previous && previous.imageId !== garment.imageId && !await tx.media.inUse(previous.imageId)) await tx.media.remove(previous.imageId);
    });
  }
  /** 软删除：保留记录与白底图，供旧搭配快照展示；衣橱与新候选不再包含它。 */
  async remove(id: string) {
    await this.uow.write('wardrobe', async tx => {
      const previous = await tx.garments.get(id); if (!previous || previous.deletedAt) return;
      const now = new Date().toISOString();
      await tx.garments.put({ ...previous, deletedAt: now, revision: previous.revision + 1, updatedAt: now });
      await bumpRevision(tx);
    });
  }
}
export class DexieMediaRepository implements MediaRepository {
  constructor(private readonly db: WearWiseDatabase) {}
  async get(id: string) { return (await this.db.media.get(id))?.blob; }
}
export class DexieFeedbackRepository implements FeedbackRepository {
  constructor(private readonly db: WearWiseDatabase) {}
  async put(feedback: Feedback) { await this.db.feedback.put(feedback); }
  get(outfitId: string) { return this.db.feedback.get(outfitId); }
}

/** 旧版推荐页（第 8 轮前继续使用）的批次存储。衣橱变更不再清除已展示的批次。 */
export class DexieRecommendationStore implements RecommendationStore {
  private readonly uow: DexieUnitOfWork;
  constructor(private readonly db: WearWiseDatabase) { this.uow = new DexieUnitOfWork(db); }
  snapshot() { return this.uow.readWardrobeSnapshot(); }
  async saveBatch(records: OutfitRecord[], revision: number) {
    return this.uow.write('recommendation', async tx => {
      if (Number((await tx.meta.get('wardrobeRevision'))?.value ?? 0) !== revision) throw new Error('衣橱已改变，请重新生成穿搭。');
      const previous = await tx.outfits.findBatch(records[0].batchId); if (previous.length) return previous;
      await tx.outfits.addMany(records); return records;
    });
  }
  async activate(active: ActiveBatch, isCurrent: () => boolean = () => true) {
    await this.uow.write('recommendation', async tx => {
      if (Number((await tx.meta.get('wardrobeRevision'))?.value ?? 0) !== active.wardrobeRevision) throw new Error('衣橱已改变，请重新生成穿搭。');
      if (!(await tx.outfits.findBatch(active.batchId)).length) throw new Error('推荐记录不存在。');
      if (!isCurrent()) throw new Error('选择已更改，请重新生成。');
      await tx.meta.put({ key: 'activeBatch', value: active });
      if (!isCurrent()) throw new Error('选择已更改，请重新生成。');
    });
  }
  async clearActive() { await this.uow.write('recommendation', tx => tx.meta.remove('activeBatch')); }
  async restore() {
    return this.uow.write('recommendation', async tx => {
      const active = (await tx.meta.get('activeBatch'))?.value as ActiveBatch | undefined;
      const revision = Number((await tx.meta.get('wardrobeRevision'))?.value ?? 0);
      return { active, revision, records: active ? await tx.outfits.findBatch(active.batchId) : [] };
    });
  }
  async feedback(outfitId: string, choice: FeedbackChoice) {
    await this.uow.write('feedback', async tx => {
      const outfit = await tx.outfits.get(outfitId); if (!outfit || outfit.recordVersion !== 2) throw new Error('推荐记录不存在。');
      await tx.feedback.put({ outfitId, choice, updatedAt: new Date().toISOString() });
    });
  }
  getFeedback(outfitId: string) { return this.db.feedback.get(outfitId); }
}
export const DEMO_SEED_VERSION = 3;

export class DexieDemoStore {
  private readonly uow: DexieUnitOfWork;
  constructor(private readonly db: WearWiseDatabase) { this.uow = new DexieUnitOfWork(db); }
  async ready() {
    if (!isDemoDatabase(this.db.name)) throw new Error('仅可初始化示例衣橱');
    const [version,assets] = await this.db.meta.bulkGet(['demoSeedVersion','demoAssetsVersion']);
    return version?.value===DEMO_SEED_VERSION && assets?.value===DEMO_SEED_VERSION;
  }
  async seed(payload: DemoSeedPayload | { garment: Garment; media: Media }[], reset: boolean) {
    const normalized: DemoSeedPayload = Array.isArray(payload) ? { garments: payload } : payload;
    const complete = normalized.garments.length>0 &&
      [...normalized.garments,...(normalized.inspirations??[])].every(({media})=>media.blob.type==='image/jpeg');
    await this.uow.write('demo', async tx => {
      if (tx.mode !== 'demo') throw new Error('仅可初始化示例衣橱');
      const oldRevision = Number((await tx.meta.get('wardrobeRevision'))?.value ?? 0);
      const currentVersion = Number((await tx.meta.get('demoSeedVersion'))?.value ?? 0);
      // v2 已有全套单品，保留用户改名、暂停、删除、手动添加和原有日历。
      // 既有演示库不回填虚构历史，重置后才能看到完整样例。
      if (!reset && currentVersion < DEMO_SEED_VERSION && (currentVersion > 0 || oldRevision > 0 ||
          (await Promise.all([this.db.garments,this.db.state,this.db.inspirations,this.db.preferences,this.db.results,
            this.db.media,this.db.feedback,this.db.outfits].map(t=>t.count()))).some(n=>n>0))) {
        const existing = await tx.garments.list();
        const additions = currentVersion === 1 ? normalized.garments : [];
        for (const {garment,media} of additions) {
          if (existing.some(g=>g.name===garment.name && g.category===garment.category)) continue;
          await tx.media.add(media);
          await tx.garments.add(garment);
        }
        await tx.meta.put({key:'wardrobeRevision',value:oldRevision+1});
        await tx.meta.put({key:'demoSeedVersion',value:DEMO_SEED_VERSION});
        await tx.meta.remove('activeBatch');
        return;
      }
      if (!reset && currentVersion === DEMO_SEED_VERSION) {
        // 素材就绪标记与修复同一事务提交，部分下载或失败回滚后下次仍会修复。
        if (complete) await tx.meta.put({key:'demoAssetsVersion',value:DEMO_SEED_VERSION});
        // 保留媒体 ID，避免重建示例库导致用户数据和历史搭配丢失。
        const candidates: { id: string; fresh: Blob; fallback: Blob }[] = [];
        const [garments, inspirations] = await Promise.all([tx.garments.list(), this.db.inspirations.toArray()]);
        for (const item of garments) {
          if (item.sourceType !== 'demo' || item.deletedAt || item.revision !== 1) continue;
          const entry = normalized.garments.find(({ garment }) =>
            garment.name === item.name && garment.category === item.category &&
            garment.color === item.color && garment.description === item.description);
          if (entry?.media.blob.type === 'image/jpeg') {
            candidates.push({ id: item.imageId, fresh: entry.media.blob, fallback: illustration(item.category, item.color) });
          }
        }
        for (const item of inspirations) {
          if (item.revision !== 1) continue;
          const entry = normalized.inspirations?.find(({ inspiration }) =>
            inspiration.name === item.name && inspiration.analysis === item.analysis);
          if (entry?.media.blob.type === 'image/jpeg') {
            candidates.push({ id: item.imageId, fresh: entry.media.blob, fallback: illustration('outerwear', '卡其色') });
          }
        }
        if (!candidates.length) return;
        const saved = await this.db.media.bulkGet(candidates.map(item => item.id));
        const missing = candidates.filter(({ fallback }, index) => {
          const blob = saved[index]?.blob;
          return blob?.type === fallback.type && blob.size === fallback.size;
        });
        if (!missing.length) return;
        // 只比较疑似占位图的实际内容。等待 Blob 解码时保持写事务有效。
        const matches = await Dexie.waitFor(Promise.all(missing.map(async ({ id, fallback }) => {
          const blob = saved.find(media => media?.id === id)!.blob;
          return (await blob.text()) === (await fallback.text());
        })));
        await Promise.all(missing.map(({ id, fresh }, i) => matches[i] && tx.media.put({ id, blob: fresh })));
        return;
      }
      if (!reset && currentVersion > DEMO_SEED_VERSION) throw new Error('示例衣橱版本较新，请刷新页面。');
      // 仅在重置或首次初始化时建立示例库。
      await tx.garments.clear();
      await tx.media.clear();
      await tx.outfits.clear();
      await tx.feedback.clear();
      await tx.meta.clear();
      await tx.clearRound2();
      for (const record of normalized.garments) {
        await tx.media.add(record.media);
        await tx.garments.add(record.garment);
      }
      for (const insp of normalized.inspirations ?? []) {
        await tx.media.add(insp.media);
      }
      await tx.seedRound2({
        inspirations: normalized.inspirations?.map(item => item.inspiration),
        preferences: normalized.preferences,
        homeResult: normalized.homeResult,
        homeState: normalized.homeState
      });
      const days = (normalized.history ?? []).map(day => daySchema.parse(day));
      await this.db.state.bulkAdd(days.map(value => ({key:dayPrefix+value.date,value})));
      await this.db.wearEntries.bulkAdd(days.flatMap(confirmedEntries));
      await this.db.state.put(nextWearRevision());
      await tx.meta.put({ key: 'wardrobeRevision', value: oldRevision + 1 });
      await tx.meta.put({ key: 'demoSeedVersion', value: DEMO_SEED_VERSION });
      if (complete) await tx.meta.put({key:'demoAssetsVersion',value:DEMO_SEED_VERSION});
      await tx.meta.remove('activeBatch');
    });
  }
}
