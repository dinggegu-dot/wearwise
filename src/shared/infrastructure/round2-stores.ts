import { wearRevision } from '@/modules/wear-log/analysis';
import { inspirationSchema, type Inspiration, type InspirationPatch, type InspirationStore } from '@/modules/inspiration';
import { preferenceSchema, type Preference, type PreferencePatch, type PreferenceStore, type SummaryCandidate } from '@/modules/preferences';
import {
  sameConditions, defaultSettingsDraft, feedbackDraftSchema, appliedConditionsSchema, outfitResultSchema, stateKeys, stateSchemas, type AdjustmentKind, type FeedbackDraft, type HomeState,
  type OutfitResult, type RoundState, type SessionStore, type SettingsDraft, type WriteGuard
} from '@/modules/session';
import { availability, garmentSchema, isCandidate, type Media } from '@/modules/wardrobe';
import type { City } from '@/modules/weather';
import { releaseImages, imageTables, type WearWiseDatabase } from '@/shared/infrastructure/database';

type StateKey = keyof typeof stateSchemas;
async function readState<K extends StateKey>(db: WearWiseDatabase, key: K) {
  const record = await db.state.get(key);
  if (!record) return undefined;
  const parsed = stateSchemas[key].safeParse(record.value);
  if (!parsed.success) throw new Error('本地数据状态无效，请检查数据后重试');
  return parsed.data as import('zod').infer<(typeof stateSchemas)[K]>;
}
async function writeState<K extends StateKey>(db: WearWiseDatabase, key: K, value: unknown) {
  await db.state.put({ key, value: stateSchemas[key].parse(value) });
}

// —————————————————— 灵感 ——————————————————
export class DexieInspirationStore implements InspirationStore {
  constructor(private readonly db: WearWiseDatabase) {}
  async list() { return (await this.db.inspirations.orderBy('createdAt').reverse().toArray()).map(i => inspirationSchema.parse(i)); }
  async get(id: string) { const v = await this.db.inspirations.get(id); return v ? inspirationSchema.parse(v) : undefined; }
  async createOnce(record: Inspiration, media: Media) {
    const value = inspirationSchema.parse(record);
    return this.db.transaction('rw', this.db.inspirations, this.db.media, async () => {
      const existing = await this.db.inspirations.get(value.id); if (existing) return existing;
      if (media.id !== value.imageId || !(media.blob instanceof Blob)) throw new Error('图片数据无效');
      await this.db.media.add(media); await this.db.inspirations.add(value); return value;
    });
  }
  async update(id: string, expectedRevision: number, patch: InspirationPatch, media?: Media) {
    return this.db.transaction('rw', imageTables(this.db), async () => {
      const previous = await this.db.inspirations.get(id); if (!previous) throw new Error('灵感不存在，请刷新后重试');
      if (previous.revision !== expectedRevision) throw new Error('灵感已被修改，请刷新后重试');
      if (media && !(media.blob instanceof Blob)) throw new Error('图片数据无效');
      const next = inspirationSchema.parse({ ...previous, ...patch, imageId: media?.id ?? previous.imageId, revision: previous.revision + 1, updatedAt: new Date().toISOString() });
      if (media) await this.db.media.add(media);
      await this.db.inspirations.put(next);
      if (media) await releaseImages(this.db, [previous.imageId]);
      const affectedSummaryIds = (await this.db.preferences.where('group').equals('inspiration').toArray())
        .filter(p => p.state === 'active' && !p.userEdited && p.inspiration?.sourceIds.includes(id)).map(p => p.id);
      return { inspiration: next, affectedSummaryIds };
    });
  }
  async remove(id: string) {
    return this.db.transaction('rw', imageTables(this.db), async () => {
      const previous = await this.db.inspirations.get(id);
      if (!previous) return { removedSummaryIds: [], affectedSummaryIds: [] };
      await this.db.inspirations.delete(id);
      const removedSummaryIds: string[] = [], affectedSummaryIds: string[] = [];
      for (const p of await this.db.preferences.where('group').equals('inspiration').toArray()) {
        if (!p.inspiration?.sourceIds.includes(id)) continue;
        const sourceIds = p.inspiration.sourceIds.filter(s => s !== id);
        // 失去全部依据、且未被用户手改的自动归纳移除；其他灵感仍支持的保留。用户删除标记与手改条目保留。
        if (p.state === 'active' && !p.userEdited && !sourceIds.length) { await this.db.preferences.delete(p.id); removedSummaryIds.push(p.id); continue; }
        await this.db.preferences.put({ ...p, inspiration: { ...p.inspiration, sourceIds }, revision: p.revision + 1, updatedAt: new Date().toISOString() });
        if (p.state === 'active' && !p.userEdited) affectedSummaryIds.push(p.id);
      }
      await releaseImages(this.db, [previous.imageId]);
      return { removedSummaryIds, affectedSummaryIds };
    });
  }
}

// —————————————————— 长期偏好 ——————————————————
export class DexiePreferenceStore implements PreferenceStore {
  constructor(private readonly db: WearWiseDatabase) {}
  async list() { return (await this.db.preferences.toArray()).map(p => preferenceSchema.parse(p)); }
  async get(id: string) { const v = await this.db.preferences.get(id); return v ? preferenceSchema.parse(v) : undefined; }
  async add(record: Preference) {
    const value = preferenceSchema.parse(record);
    return this.db.transaction('rw', this.db.preferences, async () => {
      const existing = await this.db.preferences.get(value.id); if (existing) return existing;
      await this.db.preferences.add(value); return value;
    });
  }
  async update(id: string, expectedRevision: number, patch: PreferencePatch) {
    return this.db.transaction('rw', this.db.preferences, this.db.state, async () => {
      const previous = await this.db.preferences.get(id);
      if (!previous || previous.state !== 'active') throw new Error('偏好不存在，请刷新后重试');
      if (previous.revision !== expectedRevision) throw new Error('偏好已被修改，请刷新后重试');
      if (patch.choice && previous.group !== 'feedback') throw new Error('只有永久反馈可以修改评价');
      const next = preferenceSchema.parse({
        ...previous, content: patch.content ?? previous.content, userEdited: true,
        ...(previous.feedback ? { feedback: { ...previous.feedback, choice: patch.choice ?? previous.feedback.choice } } : {}),
        revision: previous.revision + 1, updatedAt: new Date().toISOString()
      });
      await this.db.preferences.put(next);
      if (next.group === 'feedback') await this.syncRoundCopy(id, f => ({ ...f, reason: next.content, choice: next.feedback!.choice }));
      return next;
    });
  }
  async remove(id: string) {
    await this.db.transaction('rw', this.db.preferences, this.db.state, async () => {
      const previous = await this.db.preferences.get(id); if (!previous || previous.state === 'deleted') return;
      if (previous.group === 'inspiration') {
        // 留下删除标记：再次归纳相同内容时不自动恢复。
        await this.db.preferences.put({ ...previous, state: 'deleted', revision: previous.revision + 1, updatedAt: new Date().toISOString() });
        return;
      }
      await this.db.preferences.delete(id);
      if (previous.group === 'feedback') await this.syncRoundCopy(id, () => null);
    });
  }
  async applySummaries(candidates: SummaryCandidate[]) {
    return this.db.transaction('rw', this.db.preferences, async () => {
      const existing = new Map((await this.db.preferences.where('group').equals('inspiration').toArray()).map(p => [p.inspiration!.key, p]));
      const added: string[] = [], updated: string[] = [], skipped: string[] = [];
      const now = new Date().toISOString();
      for (const c of candidates) {
        const p = existing.get(c.key);
        if (!p) {
          const value = preferenceSchema.parse({ id: crypto.randomUUID(), group: 'inspiration', content: c.content, state: 'active', userEdited: false, inspiration: { key: c.key, sourceIds: [...new Set(c.sourceIds)] }, revision: 1, createdAt: now, updatedAt: now });
          await this.db.preferences.add(value); existing.set(c.key, value); added.push(value.id); continue;
        }
        const sources = { key: c.key, sourceIds: [...new Set(c.sourceIds)] };
        if (p.state === 'deleted' || p.userEdited) { await this.db.preferences.put({ ...p, inspiration: sources, updatedAt: now }); skipped.push(p.id); continue; }
        await this.db.preferences.put(preferenceSchema.parse({ ...p, content: c.content, inspiration: sources, revision: p.revision + 1, updatedAt: now })); updated.push(p.id);
      }
      return { added, updated, skipped };
    });
  }
  async reconcileSummaries(candidates: SummaryCandidate[]) {
    return this.db.transaction('rw', this.db.preferences, async () => {
      const incoming = new Set(candidates.map(candidate => candidate.key));
      const existing = new Map((await this.db.preferences.where('group').equals('inspiration').toArray()).map(p => [p.inspiration!.key, p]));
      const result = { added: [] as string[], updated: [] as string[], skipped: [] as string[], removed: [] as string[] };
      const now = new Date().toISOString();
      for (const candidate of candidates) {
        const sourceIds = [...new Set(candidate.sourceIds)];
        if (!sourceIds.length) continue;
        const previous = existing.get(candidate.key);
        if (!previous) {
          const value = preferenceSchema.parse({ id: crypto.randomUUID(), group: 'inspiration', content: candidate.content, state: 'active', userEdited: false, inspiration: { key: candidate.key, sourceIds }, revision: 1, createdAt: now, updatedAt: now });
          await this.db.preferences.add(value); result.added.push(value.id);
        } else if (previous.state === 'deleted' || previous.userEdited) {
          if (JSON.stringify(previous.inspiration!.sourceIds) !== JSON.stringify(sourceIds)) await this.db.preferences.put(preferenceSchema.parse({ ...previous, inspiration: { key: candidate.key, sourceIds }, revision: previous.revision + 1, updatedAt: now }));
          result.skipped.push(previous.id);
        } else {
          if (previous.content !== candidate.content || JSON.stringify(previous.inspiration!.sourceIds) !== JSON.stringify(sourceIds)) {
            await this.db.preferences.put(preferenceSchema.parse({ ...previous, content: candidate.content, inspiration: { key: candidate.key, sourceIds }, revision: previous.revision + 1, updatedAt: now }));
            result.updated.push(previous.id);
          }
        }
      }
      for (const previous of existing.values()) {
        if (incoming.has(previous.inspiration!.key)) continue;
        if (previous.state === 'deleted' || previous.userEdited) {
          if (previous.inspiration!.sourceIds.length) await this.db.preferences.put(preferenceSchema.parse({ ...previous, inspiration: { ...previous.inspiration!, sourceIds: [] }, revision: previous.revision + 1, updatedAt: now }));
        } else {
          await this.db.preferences.delete(previous.id); result.removed.push(previous.id);
        }
      }
      return result;
    });
  }
  /** 同步当前轮中与永久反馈对应的副本；本轮副本已随新轮清除时无需重建。 */
  private async syncRoundCopy(preferenceId: string, change: (f: RoundState['feedback'][number]) => RoundState['feedback'][number] | null) {
    const round = await readState(this.db, stateKeys.round); if (!round) return;
    const index = round.feedback.findIndex(f => f.preferenceId === preferenceId); if (index < 0) return;
    const next = change(round.feedback[index]);
    const feedback = next ? round.feedback.map((f, i) => i === index ? next : f) : round.feedback.filter((_, i) => i !== index);
    await writeState(this.db, stateKeys.round, { ...round, feedback, revision: round.revision + 1 });
  }
}

// —————————————————— 推荐过程 ——————————————————
export class DexieSessionStore implements SessionStore {
  async getWearVersion() { return String((await this.db.state.get(wearRevision))?.value ?? 'initial'); }
  constructor(private readonly db: WearWiseDatabase) {}
  getCity() { return readState(this.db, stateKeys.city) as Promise<City | undefined>; }
  async setCity(city: City) { await this.db.transaction('rw', this.db.state, () => writeState(this.db, stateKeys.city, city)); }
  getSettingsDraft() { return readState(this.db, stateKeys.settingsDraft); }
  async saveSettingsDraft(draft: SettingsDraft, expected?: SettingsDraft, reference?: Media) {
    await this.db.transaction('rw', imageTables(this.db), async () => {
      const previous = await readState(this.db, stateKeys.settingsDraft);
      if (expected && !sameConditions(previous ?? defaultSettingsDraft(),expected))
        throw new Error('另一页已修改穿搭要求。未覆盖原草稿，请刷新后再编辑。');
      // 同一次写入保存新图片和所属草稿，避免中途报错或关闭页面留下孤立图片。
      if (reference) {
        if (!(reference.blob instanceof Blob) || !draft.preference.imageIds.includes(reference.id)) throw new Error('请先确认要使用的参考图。');
        await this.db.media.add(reference);
      }
      for (const id of draft.preference.imageIds) if (!await this.db.media.get(id)) throw new Error('参考图不存在，请重新上传');
      await writeState(this.db, stateKeys.settingsDraft, draft);
      // 草稿和本轮已应用条件都不再引用的参考图才释放。
      if (previous) await releaseImages(this.db, previous.preference.imageIds.filter(id => !draft.preference.imageIds.includes(id)));
    });
  }
  async addReferenceImage(blob: Blob) {
    if (!(blob instanceof Blob)) throw new Error('图片数据无效');
    const id = crypto.randomUUID(); await this.db.media.add({ id, blob }); return id;
  }
  async readRound() {
    return this.db.transaction('r', this.db.state, this.db.results, async () => {
      const round = await readState(this.db, stateKeys.round);
      if (!round) return { results: [] };
      const results = (await this.db.results.where('roundId').equals(round.roundId).toArray()).map(r => outfitResultSchema.parse(r)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const draft = await readState(this.db, stateKeys.feedbackDraft);
      return { round, current: results.find(r => r.id === round.currentResultId), results, ...(draft && draft.roundId === round.roundId ? { feedbackDraft: draft } : {}) };
    });
  }
  async getResult(id: string) { const v = await this.db.results.get(id); return v ? outfitResultSchema.parse(v) : undefined; }
  async snapshotGarments(ids: string[]) {
    const items = await this.db.garments.bulkGet(ids);
    if (items.some(g => !g)) throw new Error('搭配中的衣物不存在，请重新生成。');
    return items.map(g => garmentSchema.parse(g));
  }
  async commitNewRound(input: Parameters<SessionStore['commitNewRound']>[0], now: Date) {
    const result = outfitResultSchema.parse(input.result), applied = appliedConditionsSchema.parse(input.applied);
    if (result.surface !== 'recommendations' || result.roundId !== input.roundId) throw new Error('结果与本轮不一致');
    return this.db.transaction('rw', imageTables(this.db), async () => {
      await this.requireCandidates(result.garmentIds, now);
      if (applied.preference) for (const id of applied.preference.imageIds) if (!await this.db.media.get(id)) throw new Error('参考图不存在，请重新上传');
      const previous = await readState(this.db, stateKeys.round);
      const guard = input.guard;
      if (guard?.previous) {
        const [draft, feedback, city] = await Promise.all([
          readState(this.db, stateKeys.settingsDraft), readState(this.db, stateKeys.feedbackDraft), readState(this.db, stateKeys.city)
        ]);
        if ((previous?.roundId ?? null) !== guard.previous.roundId || (previous?.revision ?? 0) !== guard.revision ||
          JSON.stringify(draft ?? null) !== JSON.stringify(guard.previous.draft) ||
          JSON.stringify(feedback ?? null) !== JSON.stringify(guard.previous.feedback) ||
          (applied.weather && city !== applied.weather.city)) {
          throw new Error('其他页面已修改条件、搭配或反馈。已保留较新的内容，请刷新后重新生成。');
        }
        await this.checkVersions(guard, result.garmentIds);
      }
      await this.db.results.add(result);
      const round: RoundState = { roundId: input.roundId, applied, currentResultId: result.id, adjustments: [], feedback: [], startedAt: now.toISOString(), revision: (previous?.revision ?? 0) + 1 };
      await writeState(this.db, stateKeys.round, round);
      // 新轮成功：清除旧轮结果、调整记录、单次反馈与反馈草稿；长期永久反馈条目不受影响。
      await this.db.state.delete(stateKeys.feedbackDraft);
      if (previous) {
        const obsolete = await this.db.results.where('roundId').equals(previous.roundId).toArray();
        await this.db.results.where('roundId').equals(previous.roundId).delete();
        await releaseImages(this.db, [...(previous.applied.preference?.imageIds ?? []), ...obsolete.flatMap(r => r.snapshots.map(s => s.imageId))]);
      }
      return round;
    });
  }
  async commitAdjustment(input: Parameters<SessionStore['commitAdjustment']>[0], now: Date) {
    const result = outfitResultSchema.parse(input.result);
    return this.db.transaction('rw', this.db.state, this.db.results, this.db.garments, async () => {
      const round = await readState(this.db, stateKeys.round);
      if (!round || round.roundId !== input.expectedRoundId || result.roundId !== round.roundId || result.surface !== 'recommendations') throw new Error('本轮已变化，请刷新后重试。');
      if (input.guard && input.guard.revision !== round.revision) throw new Error('本轮已变化，已保留新结果，请刷新后再换。');
      const current = await this.db.results.get(round.currentResultId); if (!current) throw new Error('当前搭配不存在，请重新生成。');
      await this.checkReplacement(current, result, input.kind, input.targetGarmentId, now);
      if (input.guard) await this.checkVersions(input.guard, input.kind === 'swap-item'
        ? result.garmentIds.filter(id => !current.garmentIds.includes(id)) : result.garmentIds);
      await this.db.results.add(result);
      const next: RoundState = { ...round, currentResultId: result.id, revision: round.revision + 1,
        adjustments: [...round.adjustments, { id: crypto.randomUUID(), kind: input.kind, fromResultId: current.id, toResultId: result.id, ...(input.targetGarmentId ? { targetGarmentId: input.targetGarmentId } : {}), at: now.toISOString() }] };
      await writeState(this.db, stateKeys.round, next);
      return next;
    });
  }
  async saveFeedback(input: Parameters<SessionStore['saveFeedback']>[0]) {
    return this.db.transaction('rw', this.db.state, this.db.results, this.db.preferences, async () => {
      const round = await readState(this.db, stateKeys.round);
      if (!round || round.roundId !== input.expectedRoundId) throw new Error('本轮已变化，反馈未保存，请重试。');
      if (round.feedback.some(f => f.id === input.feedbackId)) return round;
      if (input.expectedDraft !== undefined && input.resultId !== round.currentResultId) throw new Error('当前搭配已变化，反馈未提交，请刷新后重试。');
      await this.checkFeedbackDraft(input.expectedDraft);
      const result = await this.db.results.get(input.resultId);
      if (!result || result.roundId !== round.roundId) throw new Error('搭配不存在，反馈未保存，请重试。');
      if (input.preference) await this.db.preferences.add(preferenceSchema.parse(input.preference));
      const order = Math.max(0, ...round.feedback.map(f => f.order)) + 1;
      const next: RoundState = { ...round, revision: round.revision + 1, feedback: [...round.feedback, {
        id: input.feedbackId, resultId: input.resultId, choice: input.choice, reason: input.reason, scope: input.scope,
        ...(input.preference ? { preferenceId: input.preference.id } : {}), order, savedAt: new Date().toISOString() }] };
      await writeState(this.db, stateKeys.round, next);
      const pending = await readState(this.db,stateKeys.feedbackDraft);
      if (pending?.roundId === input.expectedRoundId && pending.resultId === input.resultId)
        await this.db.state.delete(stateKeys.feedbackDraft);
      return next;
    });
  }
  private async checkFeedbackDraft(expected?: FeedbackDraft | null) {
    if (expected === undefined) return;
    const current = await readState(this.db,stateKeys.feedbackDraft);
    if (JSON.stringify(current ?? null) !== JSON.stringify(expected ? feedbackDraftSchema.parse(expected) : null))
      throw new Error('另一页修改了反馈草稿，请刷新后再操作。');
  }
  async saveFeedbackDraft(draft: FeedbackDraft, expected?: FeedbackDraft | null) {
    await this.db.transaction('rw', this.db.state, async () => {
      const round = await readState(this.db, stateKeys.round);
      if (!round || round.roundId !== draft.roundId || round.currentResultId !== draft.resultId) throw new Error('本轮已变化，请刷新后重试。');
      await this.checkFeedbackDraft(expected);
      await writeState(this.db, stateKeys.feedbackDraft, draft);
    });
  }
  async clearFeedbackDraft(expected?: FeedbackDraft | null) {
    await this.db.transaction('rw',this.db.state,async () => {
      await this.checkFeedbackDraft(expected);
      await this.db.state.delete(stateKeys.feedbackDraft);
    });
  }
  async readHome() {
    return this.db.transaction('r', this.db.state, this.db.results, async () => {
      const home = await readState(this.db, stateKeys.home);
      if (!home) return { home, current: undefined };
      const results = (await this.db.results.where('surface').equals('home').toArray())
        .map(item => outfitResultSchema.parse(item)).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
      return { home, current: results.find(r => r.id === home.currentResultId), results };
    });
  }
  async commitHome(input: Parameters<SessionStore['commitHome']>[0], now: Date) {
    const result = outfitResultSchema.parse(input.result);
    if (result.surface !== 'home' || result.roundId !== null) throw new Error('结果不属于首页');
    return this.db.transaction('rw', imageTables(this.db), async () => {
      const home = await readState(this.db, stateKeys.home);
      if (input.guard && ((home?.revision ?? 0) !== input.guard.revision || (await readState(this.db, stateKeys.city)) !== result.basis.weather?.city))
        throw new Error('首页搭配或城市已变化，已保留原结果，请刷新后重试。');
      let oldImages: string[] = [];
      let adjustments: HomeState['adjustments'] = [];
      if (input.kind === 'generate') {
        if (input.expectedResultId !== undefined && home?.currentResultId !== (input.expectedResultId ?? undefined)) throw new Error('首页搭配已变化，请刷新后重试。');
        await this.requireCandidates(result.garmentIds, now);
        if (input.guard) await this.checkVersions(input.guard, result.garmentIds);
        oldImages = (await this.db.results.where('surface').equals('home').toArray()).flatMap(r => r.snapshots.map(s => s.imageId));
        await this.db.results.where('surface').equals('home').delete();
      } else {
        if (!home || home.currentResultId !== input.expectedResultId) throw new Error('首页搭配已变化，请刷新后重试。');
        const current = await this.db.results.get(home.currentResultId); if (!current) throw new Error('当前搭配不存在，请重新生成。');
        await this.checkReplacement(current, result, input.kind, input.targetGarmentId, now);
      if (input.guard) await this.checkVersions(input.guard, input.kind === 'swap-item'
        ? result.garmentIds.filter(id => !current.garmentIds.includes(id)) : result.garmentIds);
        adjustments = [...home.adjustments, { id: crypto.randomUUID(), kind: input.kind, fromResultId: current.id, toResultId: result.id, ...(input.targetGarmentId ? { targetGarmentId: input.targetGarmentId } : {}), at: now.toISOString() }];
      }
      await this.db.results.add(result);
      const applied = input.kind === 'generate' ? input.applied : home?.applied;
      const next: HomeState = { ...(applied && { applied }), currentResultId: result.id, adjustments, revision: (home?.revision ?? 0) + 1, updatedAt: now.toISOString() };
      await writeState(this.db, stateKeys.home, next);
      await releaseImages(this.db, oldImages);
      return next;
    });
  }
  /** 在落库事务中复查发起请求时的版本，避免把旧理由配到刚改过的照片上。 */
  private async checkVersions(guard: WriteGuard, ids: string[]) {
    // 最终校验必须与写入共用事务，防止取图期间另一页撤销实穿或关闭记忆。
    if (guard.wearVersion !== undefined && await this.getWearVersion() !== guard.wearVersion)
      throw new Error('穿着记录或轮换方式已修改，请重新生成。');
    const revisions = new Map(guard.versions);
    const items = await this.db.garments.bulkGet(ids);
    if (items.some(item => !item || revisions.get(item.id) !== (item.revision ?? 1)))
      throw new Error('生成期间衣物已修改，已保留原搭配，请重试。');
  }
  /** 新整套：全部衣物须当前可用。 */
  private async requireCandidates(ids: string[], now: Date) {
    const items = await this.db.garments.bulkGet(ids);
    const bad = items.map((g, i) => ({ g, id: ids[i] })).filter(({ g }) => !isCandidate(g, now));
    if (bad.length) throw new Error(`搭配包含不可用衣物：${bad.map(({ g, id }) => `${g?.name ?? id}（${{ deleted: '已删除', paused: '暂停中', missing: '不存在', available: '' }[availability(g, now)]}）`).join('、')}`);
  }
  /** 连续调整校验：换单件只替换目标位置且替代须可用，其他位置可保留已删除/暂停衣物；换整套须是不同组合且全部可用。 */
  private async checkReplacement(current: OutfitResult, next: OutfitResult, kind: AdjustmentKind, target: string | undefined, now: Date) {
    const before = new Set(current.garmentIds), after = new Set(next.garmentIds);
    if (kind === 'swap-item') {
      if (!target || !before.has(target)) throw new Error('要更换的衣物不在当前搭配中');
      if (after.has(target)) throw new Error('暂无合适的替代衣物');
      const kept = current.garmentIds.filter(id => id !== target);
      const added = next.garmentIds.filter(id => !before.has(id));
      if (!kept.every(id => after.has(id)) || added.length !== 1 || after.size !== before.size) throw new Error('换掉这件只能替换指定单品');
      await this.requireCandidates(added, now);
      return;
    }
    if ([...after].sort().join('|') === [...before].sort().join('|')) throw new Error('暂无其他符合要求的搭配');
    await this.requireCandidates(next.garmentIds, now);
  }
}
