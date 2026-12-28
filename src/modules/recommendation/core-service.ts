import type { WearProfile } from '@/modules/wear-log/analysis';
import { beijingDate } from '@/shared/domain/beijing-date';

import type { Garment } from '@/modules/wardrobe';
import { WardrobeService } from '@/modules/wardrobe';
import type { Weather, WeatherProvider } from '@/modules/weather';

import {
  sameConditions,
  SessionService,
  applyDraft,
  toWeatherSnapshot,
  type RoundState,
  type SettingsDraft,
  type FeedbackDraft,
  type WeatherSnapshot,
  type HomeState
} from '@/modules/session';

import type { Preference } from '@/modules/preferences';
import type { AppliedConditions, RoundFeedback } from '@/modules/session';
import { combinationKey, completeOutfit, hasSelection, missingPieces, homeDraftSchema, walkingRelevant, type HomeDraft, type WalkingNote } from './choices';
import { requestAIRecommendation, type AIRecommendationConditions, type RecommendationEngine } from './ai-client';

export class RecommendationCoreError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false
  ) {
    super(message);
    this.name = 'RecommendationCoreError';
  }
}

export type NewRoundResult =
  | {
      status: 'committed';
      round: RoundState;
      garmentIds: string[];
      knowledgeVersion: string;
    }
  | {
      status: 'insufficient-wardrobe';
      message: string;
    };

export type SwapOutfitResult =
  | {
      status: 'committed';
      round: RoundState;
      garmentIds: string[];
      knowledgeVersion: string;
    }
  | {
      status: 'no-current-outfit';
      message: string;
    }
  | {
      status: 'insufficient-wardrobe';
      message: string;
    }
  | {
      status: 'no-alternative';
      message: string;
    }
  | {
      status: 'no-feedback';
      message: string;
    };

export type SwapItemResult =
  | {
      status: 'committed';
      round: RoundState;
      garmentIds: string[];
      knowledgeVersion: string;
    }
  | {
      status: 'no-current-outfit';
      message: string;
    }
  | {
      status: 'no-alternative';
      message: string;
    };

export type HomeRecommendationResult =
  | {
      status: 'committed';
      home: HomeState;
      garmentIds: string[];
      knowledgeVersion: string;
    }
  | {
      status: 'insufficient-wardrobe';
      message: string;
    }
  | {
      status: 'no-current-outfit' | 'no-alternative';
      message: string;
    };

export interface RecommendationCoreDependencies {
  session: SessionService;
  wardrobe: WardrobeService;
  weather: WeatherProvider;
  now?: () => Date;
  walkingNotes?: () => Promise<WalkingNote[]>;
  wearProfile?: (garments:Garment[]) => Promise<WearProfile|undefined>;
  /** 仅示例模式允许示例天气。 */
  allowExampleWeather?: boolean;
}

type OperationOptions = { signal?:AbortSignal; expectedEngine?:RecommendationEngine; expectedResultId?:string|null };
type GenerateOptions = OperationOptions & {
  expectedDraft?:SettingsDraft;
  expectedFeedback?:FeedbackDraft|null;
  expectedCity?:WeatherSnapshot['city'];
  expectedRevision?:number;
};
function requireSameResult(options:OperationOptions, actual?:string) {
  if (options.expectedResultId !== undefined && options.expectedResultId !== (actual ?? null)) {
    throw new RecommendationCoreError('RESULT_CHANGED','另一页已更新搭配，请刷新后再操作。');
  }
}

/**
 * 常规搭配：上衣 + 下装 + 鞋。
 * 连衣裙搭配：连衣裙 + 鞋。
 * 外套为可选叠穿单品。
 */
function hasCompleteOutfit(garments: Garment[]): boolean {
  return !missingPieces(garments);
}

/**
 * 验证 AI 返回的搭配是否符合基本结构。
 */
function validateOutfit(
  garmentIds: string[],
  garments: Array<Pick<Garment, 'id' | 'category'>>
): boolean {
  if (
    garmentIds.length === 0 ||
    garmentIds.length > 8 ||
    new Set(garmentIds).size !== garmentIds.length
  ) {
    return false;
  }

  const byId = new Map(garments.map(g => [g.id, g]));
  const selected = garmentIds.map(id => byId.get(id));

  if (selected.some(g => !g)) return false;

  return completeOutfit(selected as Pick<Garment,'category'>[]);
}

/**
 * 比较两套搭配是否使用完全相同的衣物，不考虑 ID 顺序。
 */
function isSameCombination(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;

  const sortedA = [...a].sort();
  const sortedB = [...b].sort();

  return sortedA.every((id, index) => id === sortedB[index]);
}

export class RecommendationCoreService {
  private readonly session: SessionService;
  private readonly wardrobe: WardrobeService;
  private readonly weather: WeatherProvider;
  private readonly now: () => Date;
  private readonly allowExampleWeather: boolean;
  private readonly wearProfile?: RecommendationCoreDependencies['wearProfile'];
  private readonly walkingNotes?: () => Promise<WalkingNote[]>;

  constructor(dependencies: RecommendationCoreDependencies) {
    this.walkingNotes = dependencies.walkingNotes;
    this.wearProfile = dependencies.wearProfile;
    this.session = dependencies.session;
    this.wardrobe = dependencies.wardrobe;
    this.weather = dependencies.weather;
    this.now = dependencies.now ?? (() => new Date());
    this.allowExampleWeather = dependencies.allowExampleWeather ?? false;
  }

  /** 只传入开启的条件和相关备注。原始偏好与反馈保留在设备，超量时优先最近的修改。 */
  private async conditionsFor(
    applied: Pick<AppliedConditions, 'weather' | 'memory' | 'selection' | 'scene' | 'preference'>,
    candidates: Garment[], longTerm: Preference[], feedback: RoundFeedback[] = []
  ) {
    const conditions: AIRecommendationConditions = {};
    if (applied.weather) conditions.weather = applied.weather;
    if (applied.scene) conditions.scene = applied.scene;
    if (applied.preference) conditions.preference = applied.preference;
    if (hasSelection(applied.selection)) conditions.selection = applied.selection;
    if (applied.memory && longTerm.length) {
      const recent = longTerm.length <= 100 ? longTerm :
        [...longTerm].sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.id.localeCompare(b.id)).slice(-100);
      const notes = recent.filter(item => item.content.trim()).map(item =>
        '【' + item.group + (item.feedback ? '/' + item.feedback.choice : '') + '】' + item.content);
      if (notes.length) conditions.memory = notes;
      // 只在原组合依然可用时参考整套评价。相同组合只采用最近一次评价。
      const byId = new Map(candidates.map(g => [g.id,g]));
      const ratings = new Map<string,{ garmentIds:string[]; choice:'like'|'dislike'; updatedAt:string }>();
      for (const item of recent) {
        const ids = item.feedback?.outfit?.garmentIds;
        if (!ids || !item.feedback || !validateOutfit(ids,candidates)) continue;
        const key = combinationKey(ids);
        const rating = ratings.get(key);
        if (rating && rating.updatedAt > item.updatedAt) continue;
        if (item.feedback.outfit.snapshots.some(s => byId.get(s.id)?.category !== s.category)) continue;
        ratings.set(key,{garmentIds:ids,choice:item.feedback.choice,updatedAt:item.updatedAt});
      }
      if (ratings.size) conditions.outfitFeedback = [...ratings.values()].map(({garmentIds,choice}) => ({garmentIds,choice}));
    }
    if (feedback.length) conditions.feedback = feedback.slice(-30).map(({ choice, reason }) => ({ choice, reason }));
    if (applied.memory && this.wearProfile) {
      const profile = await this.wearProfile(candidates);
      if (profile) conditions.rotation = profile;
    }
    if (applied.memory && this.walkingNotes && walkingRelevant(conditions)) {
      const shoes = new Set(candidates.filter(item => item.category === 'shoes').map(item => item.id));
      const notes = (await this.walkingNotes()).filter(note => shoes.has(note.id));
      if (notes.length) conditions.walking = notes;
    }
    return conditions;
  }

  private async checkWear(conditions:AIRecommendationConditions, candidates:Garment[], enabled:boolean) {
    if (!enabled || !this.wearProfile) return;
    if (JSON.stringify(conditions.rotation) !== JSON.stringify(await this.wearProfile(candidates))) {
      throw new RecommendationCoreError('WEAR_CHANGED','穿着记录或轮换方式已变化，请重新生成。');
    }
  }

  private async requireOutfitImages(items: Array<Pick<Garment, 'imageId'> | undefined>) {
    for (const item of items) {
      if (!item?.imageId || !(await this.wardrobe.image(item.imageId))?.size) {
        throw new RecommendationCoreError(
          'IMAGE_UNAVAILABLE',
          '搭配图片暂时无法读取，已保留原结果，请重试。',
          true
        );
      }
    }
  }

  /**
   * 新一轮生成：读取最新草稿；不继承旧轮临时反馈。
   */
  async generateNewRound(
    options: GenerateOptions = {}
  ): Promise<NewRoundResult> {
    const now = this.now();

    // 1. 读取新一轮上下文。
    const context = await this.session.newRoundContext(now);
    const { draft, candidates, longTerm } = context;
    if ((options.expectedDraft && !sameConditions(draft,options.expectedDraft)) ||
      (options.expectedRevision !== undefined && options.expectedRevision !== context.guard?.revision) ||
      (options.expectedDraft && JSON.stringify(options.expectedFeedback ?? null) !==
        JSON.stringify(context.guard?.previous?.feedback ?? null))) {
      throw new RecommendationCoreError('SETTINGS_CHANGED', '另一页已修改条件、反馈或当前搭配。草稿仍在，请刷新后确认再生成。');
    }

    // 2. 衣橱完整性检查。
    if (!hasCompleteOutfit(candidates)) {
      return {
        status: 'insufficient-wardrobe',
        message:
          '当前可用衣橱不足，需添加或恢复' + missingPieces(candidates) + '。'
      };
    }

    // 3. 根据天气开关获取天气。
    let weatherSnapshot: WeatherSnapshot | null = null;

    if (draft.weather) {
      const city = await this.session.getCity();
      if (options.expectedCity && city !== options.expectedCity)
        throw new RecommendationCoreError('CITY_CHANGED', '当前城市已变化，请确认天气后再生成。');

      if (!city) {
        throw new RecommendationCoreError(
          'CITY_REQUIRED',
          '请先选择城市，再生成穿搭。'
        );
      }

      let weather: Weather;

      try {
        weather = await this.weather.current(city, options.signal);
      } catch {
        options.signal?.throwIfAborted();

        throw new RecommendationCoreError(
          'WEATHER_UNAVAILABLE',
          '天气暂时无法获取，请重试。',
          true
        );
      }

      if (!this.allowExampleWeather && (weather.example || weather.source === 'example')) {
        throw new RecommendationCoreError(
          'WEATHER_UNAVAILABLE',
          '当前天气数据不是实时天气，请重新获取。',
          true
        );
      }

      const usedFields = [
        'temperature',
        'apparentTemperature'
      ];

      if (
        weather.weatherCode !== null &&
        weather.weatherCode !== undefined
      ) {
        usedFields.push('weatherCode');
      }

      if (
        weather.temperatureMin !== null &&
        weather.temperatureMin !== undefined
      ) {
        usedFields.push('temperatureMin');
      }

      if (
        weather.temperatureMax !== null &&
        weather.temperatureMax !== undefined
      ) {
        usedFields.push('temperatureMax');
      }

      weatherSnapshot = toWeatherSnapshot(weather, usedFields);
    }

    // 4. 由 Session 统一处理四项开关和空值。
    const applied = applyDraft(draft, weatherSnapshot, now);

    const conditions = await this.conditionsFor(applied, candidates, longTerm);
    // 新一轮不继承旧轮单次反馈。
    const referenceImages = new Map<string, Blob>();

    // 6. 读取本次允许使用的参考图。
    if (applied.preference?.imageIds.length) {
      for (const imageId of applied.preference.imageIds) {
        const blob = await this.wardrobe.image(imageId);

        if (!blob) {
          throw new RecommendationCoreError(
            'REFERENCE_IMAGE_UNAVAILABLE',
            '喜好参考图不存在或无法读取，请重新上传。'
          );
        }

        referenceImages.set(imageId, blob);
      }
    }

    // 7. 调用 AI。
    const aiResult = await requestAIRecommendation(
      {
        wardrobe: candidates,
        conditions,
        ...(referenceImages.size ? { referenceImages } : {})
      },
      { signal: options.signal, ...(options.expectedEngine && { expectedEngine:options.expectedEngine }), source: 'recommendations' }
    );

    options.signal?.throwIfAborted();

    await this.checkWear(conditions,candidates,applied.memory);
    // 8. 再次检查设置，避免生成期间用户修改条件。
    const latestDraft = await this.session.getSettingsDraft();

    if (!sameConditions(draft, latestDraft)) {
      throw new RecommendationCoreError(
        'SETTINGS_CHANGED',
        '推荐条件在生成期间发生变化，请重新生成。'
      );
    }

    // 9. 再次读取实时可用衣物。
    const currentCandidates = await this.wardrobe.candidates(this.now());

    const currentById = new Map(
      currentCandidates.map(g => [g.id, g])
    );

    const selectedGarments = aiResult.garmentIds.map(
      id => currentById.get(id)
    );

    if (selectedGarments.some(g => !g)) {
      throw new RecommendationCoreError(
        'GARMENT_UNAVAILABLE',
        '推荐结果中有衣物已被删除或暂停，请重新生成。'
      );
    }

    if (
      !validateOutfit(
        aiResult.garmentIds,
        selectedGarments as Garment[]
      )
    ) {
      throw new RecommendationCoreError(
        'AI_INVALID_OUTFIT',
        'AI 返回的搭配不符合完整穿搭结构，请重新生成。'
      );
    }

    await this.requireOutfitImages(selectedGarments);

    // 10. 提交新一轮。
    // 只有成功提交后，旧轮临时反馈才会被清除。
    options.signal?.throwIfAborted();

    const round = await this.session.commitNewRound(
      {
        weather: weatherSnapshot,
        memoryUsed: applied.memory,
        ...(context.guard && { guard: context.guard }),
        result: {
          garmentIds: aiResult.garmentIds,
          reason: aiResult.reason,
          knowledgeVersion: aiResult.knowledgeVersion
        }
      },
      this.now()
    );

    return {
      status: 'committed',
      round,
      garmentIds: aiResult.garmentIds,
      knowledgeVersion: aiResult.knowledgeVersion
    };
  }

  /**
   * 换整套：
   * - 沿用当前轮次已应用条件；
   * - 读取本轮有效反馈；
   * - 不开始新轮；
   * - 不清除有效反馈；
   * - 新组合不能与当前组合完全相同。
   */
  async swapOutfit(
    options: OperationOptions = {}
  ): Promise<SwapOutfitResult> {
    return this.runOutfitSwap('swap-outfit', options);
  }

  async feedbackSwap(
    options: OperationOptions = {}
  ): Promise<SwapOutfitResult> {
    return this.runOutfitSwap('feedback-swap', options);
  }

  private async runOutfitSwap(
    kind: 'swap-outfit' | 'feedback-swap',
    options: OperationOptions = {}
  ): Promise<SwapOutfitResult> {
    const now = this.now();

    // 1. 获取当前轮次上下文。
    const context = await this.session.adjustmentContext(now);
    requireSameResult(options,context?.current?.id);

    if (!context?.current || !context.current.roundId) {
      return {
        status: 'no-current-outfit',
        message: '当前没有可替换的搭配，请先生成一套穿搭。'
      };
    }

    const { applied, current, feedback, longTerm } = context;

    const currentGarmentIds = [...current.garmentIds];
    const expectedRoundId = current.roundId;

    if (!expectedRoundId) {
      return {
        status: 'no-current-outfit',
        message: '当前搭配没有有效的轮次信息，请重新生成。'
      };
    }

    // 2. 获取最新可用衣橱。
    const liveCandidates = await this.wardrobe.candidates(now);

    if (!hasCompleteOutfit(liveCandidates)) {
      return {
        status: 'insufficient-wardrobe',
        message: '当前可用衣橱不足，需添加或恢复' + missingPieces(liveCandidates) + '。'
      };
    }

    const allowed = new Set(liveCandidates.map(g => g.id));

    if (kind === 'feedback-swap' && !feedback.length) {
      return { status: 'no-feedback', message: '当前没有已成功保存的反馈，请先提交喜欢或不喜欢。' };
    }
    const conditions = await this.conditionsFor(applied, liveCandidates, longTerm, feedback);

    // 4. 读取本轮已经应用的参考图。
    const referenceImages = new Map<string, Blob>();

    if (applied.preference?.imageIds.length) {
      for (const imageId of applied.preference.imageIds) {
        const blob = await this.wardrobe.image(imageId);

        if (!blob) {
          throw new RecommendationCoreError(
            'REFERENCE_IMAGE_UNAVAILABLE',
            '本轮喜好参考图无法读取，请重新上传。'
          );
        }

        referenceImages.set(imageId, blob);
      }
    }

    // 5. 调用 AI，明确要求换整套。
    const result = await requestAIRecommendation(
      {
        wardrobe: liveCandidates,
        ...(context.seen?.length && { seen: context.seen }),
        conditions,
        operation: {
          kind,
          currentGarmentIds
        },
        ...(referenceImages.size ? { referenceImages } : {})
      },
      { signal: options.signal, ...(options.expectedEngine && { expectedEngine:options.expectedEngine }), source: 'recommendations' }
    );

    options.signal?.throwIfAborted();

    await this.checkWear(conditions,liveCandidates,applied.memory);
    // 6. AI 返回后重新读取当前可用衣橱。
    const latestCandidates = await this.wardrobe.candidates(this.now());

    const latestById = new Map(
      latestCandidates.map(item => [item.id, item])
    );

    if (
      result.garmentIds.some(id => !latestById.has(id)) ||
      new Set(result.garmentIds).size !== result.garmentIds.length
    ) {
      throw new RecommendationCoreError(
        'AI_INVALID_RESPONSE',
        'AI 返回了已删除、暂停、不存在或重复的衣物。'
      );
    }

    // 7. 换整套不能返回完全相同的组合。
    if (isSameCombination(result.garmentIds, currentGarmentIds)) {
      return {
        status: 'no-alternative',
        message: '暂时没有找到不同于当前搭配的组合，原搭配保持不变。'
      };
    }

    // 8. 必须满足完整穿搭结构。
    const selected = result.garmentIds.map(
      id => latestById.get(id)
    ) as Garment[];

    if (!validateOutfit(result.garmentIds, selected)) {
      throw new RecommendationCoreError(
        'AI_INVALID_OUTFIT',
        'AI 返回的替换搭配不符合完整穿搭结构。'
      );
    }

    await this.requireOutfitImages(selected);

    // 9. 提交前再次检查当前结果没有被其他操作替换。
    const latestContext = await this.session.adjustmentContext(this.now());

    if (
      !latestContext?.current ||
      latestContext.current.id !== current.id ||
      latestContext.current.roundId !== expectedRoundId
    ) {
      throw new RecommendationCoreError(
        'ROUND_CHANGED',
        '当前搭配已经发生变化，请刷新后重试。'
      );
    }

    // 反馈若在 AI 生成过程中发生改变，不能保存过期结果。
    const originalFeedbackIds = feedback.map(item => item.id);
    const latestFeedbackIds = latestContext.feedback.map(item => item.id);

    if (
      JSON.stringify(originalFeedbackIds) !==
      JSON.stringify(latestFeedbackIds)
    ) {
      throw new RecommendationCoreError(
        'FEEDBACK_CHANGED',
        '生成期间本轮反馈发生变化，请重新推荐。'
      );
    }

    // 10. 保存调整结果。
    // commitAdjustment 不开始新轮，也不主动清除有效反馈。
    options.signal?.throwIfAborted();

    const round = await this.session.commitAdjustment(
      {
        ...(context.guard && { guard: context.guard }),
        expectedRoundId,
        kind,
        result: {
          garmentIds: result.garmentIds,
          reason: result.reason,
          knowledgeVersion: result.knowledgeVersion
        }
      },
      this.now()
    );

    return {
      status: 'committed',
      round,
      garmentIds: result.garmentIds,
      knowledgeVersion: result.knowledgeVersion
    };
  }

  /**
   * 换指定单件：
   * 1. 沿用当前轮已应用的条件和有效反馈；
   * 2. 仅替换 targetGarmentId；
   * 3. 新衣物必须属于原位置的类别；
   * 4. 其余衣物 ID 必须保持不变；
   * 5. 失败时不提交，也不清除当前结果及反馈。
   */
  async swapItem(
    targetGarmentId: string,
    options: OperationOptions = {}
  ): Promise<SwapItemResult> {
    const now = this.now();

    // 1. 读取本轮已经应用的推荐上下文。
    const context = await this.session.adjustmentContext(now);
    requireSameResult(options,context?.current?.id);

    if (!context?.current?.roundId) {
      return {
        status: 'no-current-outfit',
        message: '当前没有可替换的搭配，请先生成一套穿搭。'
      };
    }

    const { current, applied, feedback, longTerm } = context;
    const expectedRoundId = current.roundId;

    if (!expectedRoundId) {
      return {
        status: 'no-current-outfit',
        message: '当前搭配没有有效的轮次信息，请重新生成。'
      };
    }

    if (!current.garmentIds.includes(targetGarmentId)) {
      throw new RecommendationCoreError(
        'INVALID_TARGET',
        '指定衣物不属于当前搭配。'
      );
    }

    // 使用已保存的搭配快照确定原衣物类别。
    // 不能假设原衣物仍然存在于当前可用衣橱。
    const targetSnapshot = current.snapshots.find(
      item => item.id === targetGarmentId
    );

    if (!targetSnapshot) {
      throw new RecommendationCoreError(
        'INVALID_TARGET',
        '无法确定待替换衣物的类别。'
      );
    }

    const targetCategory = targetSnapshot.category;

    // 2. 读取本次可用衣橱。
    const candidates = await this.wardrobe.candidates(now);
    const candidateById = new Map(
      candidates.map(item => [item.id, item])
    );

    const otherIds = current.garmentIds.filter(
      id => id !== targetGarmentId
    );

    const keptGarments = current.snapshots.filter(item => otherIds.includes(item.id));

    // 3. 预先检查是否有同类别的可用替代衣物。
    const alternatives = candidates.filter(
      item =>
        item.category === targetCategory &&
        item.id !== targetGarmentId &&
        !otherIds.includes(item.id)
    );

    if (alternatives.length === 0) {
      return {
        status: 'no-alternative',
        message: '当前没有可替换的同类别衣物，原搭配保持不变。'
      };
    }

    const conditions = await this.conditionsFor(applied, candidates, longTerm, feedback);

    // 5. 仅读取本轮已经启用的参考图。
    const referenceImages = new Map<string, Blob>();

    if (applied.preference?.imageIds.length) {
      for (const imageId of applied.preference.imageIds) {
        const blob = await this.wardrobe.image(imageId);

        if (!blob) {
          throw new RecommendationCoreError(
            'REFERENCE_IMAGE_UNAVAILABLE',
            '本轮喜好参考图无法读取，请重新上传。'
          );
        }

        referenceImages.set(imageId, blob);
      }
    }

    // 6. 调用 AI，明确指定仅替换的目标和类别。
    const aiResult = await requestAIRecommendation(
      {
        wardrobe: candidates,
        conditions,
        operation: {
          kind: 'swap-item',
          currentGarmentIds: [...current.garmentIds],
          targetGarmentId,
          targetCategory,
          keptGarments
        },
        ...(referenceImages.size ? { referenceImages } : {})
      },
      { signal: options.signal, ...(options.expectedEngine && { expectedEngine:options.expectedEngine }), source: 'recommendations' }
    );

    options.signal?.throwIfAborted();

    await this.checkWear(conditions,candidates,applied.memory);
    // 7. 检查返回结果必须恰好替换一件衣物。
    if (
      aiResult.garmentIds.length !== current.garmentIds.length ||
      new Set(aiResult.garmentIds).size !== aiResult.garmentIds.length
    ) {
      throw new RecommendationCoreError(
        'AI_INVALID_RESPONSE',
        'AI 返回的单件替换结果数量不正确或包含重复衣物。'
      );
    }

    // 原位置的旧衣物不得继续存在于替换后的结果中。
    const newIds = aiResult.garmentIds.filter(
      id => !otherIds.includes(id)
    );

    if (
      newIds.length !== 1 ||
      newIds[0] === targetGarmentId ||
      !otherIds.every(id => aiResult.garmentIds.includes(id))
    ) {
      throw new RecommendationCoreError(
        'AI_INVALID_SWAP_ITEM',
        'AI 修改了指定位置以外的衣物，已拒绝保存。'
      );
    }

    const replacementId = newIds[0];
    const replacement = candidateById.get(replacementId);

    if (!replacement || replacement.category !== targetCategory) {
      throw new RecommendationCoreError(
        'AI_INVALID_SWAP_ITEM',
        '替换衣物不存在、不可用或类别不匹配。'
      );
    }

    // 8. 在模型返回后再次检查实时可用状态。
    const latestCandidates = await this.wardrobe.candidates(this.now());
    const latestById = new Map(
      latestCandidates.map(item => [item.id, item])
    );

    const keptById = new Map(keptGarments.map(item => [item.id, item]));
    const selected = aiResult.garmentIds.map(id => keptById.get(id) ?? latestById.get(id));

    if (selected.some(item => !item)) {
      throw new RecommendationCoreError(
        'GARMENT_UNAVAILABLE',
        '生成期间有衣物被删除或暂停，请重试。'
      );
    }

    if (
      latestById.get(replacementId)?.category !== targetCategory ||
      !validateOutfit(aiResult.garmentIds, selected as Garment[])
    ) {
      throw new RecommendationCoreError(
        'AI_INVALID_OUTFIT',
        '替换后的搭配不符合完整穿搭结构。'
      );
    }

    await this.requireOutfitImages(selected);

    // 9. 检查当前结果没有被其他调整替换。
    const latestContext = await this.session.adjustmentContext(this.now());

    if (
      !latestContext?.current ||
      latestContext.current.id !== current.id ||
      latestContext.current.roundId !== expectedRoundId
    ) {
      throw new RecommendationCoreError(
        'ROUND_CHANGED',
        '当前搭配已经发生变化，请刷新后重试。'
      );
    }

    // 10. 使用第 2 轮 Session 提交调整。
    // 保持当前轮次，不清除本轮有效反馈。
    options.signal?.throwIfAborted();

    const round = await this.session.commitAdjustment(
      {
        ...(context.guard && { guard: context.guard }),
        expectedRoundId,
        kind: 'swap-item',
        targetGarmentId,
        result: {
          garmentIds: aiResult.garmentIds,
          reason: aiResult.reason,
          knowledgeVersion: aiResult.knowledgeVersion
        }
      },
      this.now()
    );

    return {
      status: 'committed',
      round,
      garmentIds: aiResult.garmentIds,
      knowledgeVersion: aiResult.knowledgeVersion
    };
  }

  /** Home operations always use current long-term records and today's selected-city weather. */
  generateHome(options: OperationOptions & { draft?:HomeDraft } = {}): Promise<HomeRecommendationResult> {
    return this.runHome('generate', undefined, options);
  }

  swapHomeOutfit(options: OperationOptions = {}): Promise<HomeRecommendationResult> {
    return this.runHome('swap-outfit', undefined, options);
  }

  swapHomeItem(targetGarmentId: string, options: OperationOptions = {}): Promise<HomeRecommendationResult> {
    return this.runHome('swap-item', targetGarmentId, options);
  }

  private async runHome(
    kind: 'generate' | 'swap-outfit' | 'swap-item',
    targetGarmentId: string | undefined,
    options: OperationOptions & { draft?:HomeDraft }
  ): Promise<HomeRecommendationResult> {
    options.signal?.throwIfAborted();
    const now = this.now();
    const city = await this.session.getCity();
    if (!city) throw new RecommendationCoreError('CITY_REQUIRED', '请先选择城市，再生成今日穿搭。');
    const { current, home: previous, longTerm, candidates, guard, seen } = await this.session.homeContext(now);
    requireSameResult(options,current?.id);
    const applied = kind === 'generate' ? (options.draft && homeDraftSchema.parse(options.draft)) : previous?.applied;
    if (kind !== 'generate' && !current) return { status: 'no-current-outfit', message: '请先生成今日穿搭。' };

    const target = kind === 'swap-item' ? current?.snapshots.find(item => item.id === targetGarmentId) : undefined;
    if (kind === 'swap-item' && !target) throw new RecommendationCoreError('INVALID_TARGET', '指定衣物不属于首页当前搭配。');
    const keptGarments = kind === 'swap-item' ? current!.snapshots.filter(item => item.id !== targetGarmentId) : [];
    if (target) {
      const alternatives = candidates.filter(item => item.category === target.category && !current!.garmentIds.includes(item.id));
      if (!alternatives.length) return { status: 'no-alternative', message: '暂无合适的替代衣物，已保留当前搭配。' };
    } else if (!hasCompleteOutfit(candidates)) {
      return { status: 'insufficient-wardrobe', message: '当前可用衣物不足，需添加或恢复' + missingPieces(candidates) + '。' };
    }

    let weather: Weather;
    try { weather = await this.weather.current(city, options.signal); }
    catch {
      options.signal?.throwIfAborted();
      throw new RecommendationCoreError('WEATHER_UNAVAILABLE', '今日天气暂时无法获取，请重试或切换城市。', true);
    }
    if (!this.allowExampleWeather && (weather.example || weather.source === 'example')) throw new RecommendationCoreError('WEATHER_UNAVAILABLE', '首页推荐需要当前城市当天的真实天气。', true);
    const weatherSnapshot = toWeatherSnapshot(weather, ['temperature', 'apparentTemperature', 'temperatureMin', 'temperatureMax', ...(weather.weatherCode == null ? [] : ['weatherCode'])]);
    if (weatherSnapshot.date !== beijingDate(now)) throw new RecommendationCoreError('WEATHER_UNAVAILABLE', '天气不是今天的数据，请重新获取。', true);
    const conditions = await this.conditionsFor({
      memory: true, weather: weatherSnapshot, scene: null, selection: applied?.selection,
      preference: applied?.text.trim() ? { text: applied.text.trim(), styleTags: [], imageIds: [] } : null
    }, candidates, longTerm);

    const operation = target ? {
      kind: 'swap-item' as const, currentGarmentIds: [...current!.garmentIds], targetGarmentId: target.id,
      targetCategory: target.category, keptGarments
    } : kind === 'swap-outfit' ? { kind: 'swap-outfit' as const, currentGarmentIds: [...current!.garmentIds] } : undefined;
    const result = await requestAIRecommendation({
      wardrobe: candidates, conditions, ...(operation && { operation }),
      ...(kind === 'swap-outfit' && seen?.length && { seen })
    }, { signal: options.signal, ...(options.expectedEngine && { expectedEngine:options.expectedEngine }), source: 'home' });
    options.signal?.throwIfAborted();

    await this.checkWear(conditions,candidates,true);
    const latest = new Map((await this.wardrobe.candidates(this.now())).map(item => [item.id, item]));
    const retained = new Map(keptGarments.map(item => [item.id, item]));
    if (target) {
      const added = result.garmentIds.filter(id => !retained.has(id));
      if (result.garmentIds.length !== current!.garmentIds.length || added.length !== 1 || added[0] === target.id ||
          !keptGarments.every(item => result.garmentIds.includes(item.id)) || latest.get(added[0])?.category !== target.category) {
        throw new RecommendationCoreError('AI_INVALID_SWAP_ITEM', '替换结果不符合只更换指定单品的要求，已保留当前搭配。');
      }
    } else if (kind === 'swap-outfit' && isSameCombination(result.garmentIds, current!.garmentIds)) {
      return { status: 'no-alternative', message: '暂无其他符合要求的搭配，已保留当前搭配。' };
    }
    const selected = result.garmentIds.map(id => retained.get(id) ?? latest.get(id));
    if (selected.some(item => !item)) throw new RecommendationCoreError('GARMENT_UNAVAILABLE', '生成期间有候选衣物被删除或暂停，请重试。');
    if (!validateOutfit(result.garmentIds, selected as Array<Pick<Garment, 'id' | 'category'>>)) throw new RecommendationCoreError('AI_INVALID_OUTFIT', '首页推荐结果不符合完整穿搭结构。');

    await this.requireOutfitImages(selected);
    if (await this.session.getCity() !== city) throw new RecommendationCoreError('CITY_CHANGED', '生成期间城市发生变化，请重试。');
    const latestHome = await this.session.readHome();
    if (latestHome.current?.id !== current?.id) throw new RecommendationCoreError('HOME_CHANGED', '首页搭配已被其他操作修改，请重试。');
    options.signal?.throwIfAborted();
    const home = await this.session.commitHome({ kind, weather: weatherSnapshot,
      ...(guard && { guard }), ...(applied && { applied }),
      expectedResultId: current?.id ?? null, ...(target ? { targetGarmentId: target.id } : {}), result
    }, this.now());
    return { status: 'committed', home, garmentIds: result.garmentIds, knowledgeVersion: result.knowledgeVersion };
  }
}
