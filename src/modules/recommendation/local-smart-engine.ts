/**
 * WearWise 免 Key 本地智能搭配引擎（静态版和免 Key 服务共用）。
 *
 * 与服务端 /api/recommendation 共享完全一致的输入输出契约（AIRecommendationInput -> AIRecommendationResult），
 * 覆盖：新一轮生成、整套更换（swap-outfit）、指定单件替换（swap-item，严格保持其余单品冻结）、
 * 以及基于单轮/永久反馈的重新搭配（feedback-swap）。
 */
import type { Category, Garment } from '@/modules/wardrobe';
import type {
  AIRecommendationConditions,
  AIRecommendationInput,
  AIRecommendationResult
} from './ai-client';

import { makeRotation } from '@/modules/wear-log/analysis';
import { ChoiceError, combinationKey, planChoices, positivePart, walkingRelevant } from './choices';

const NEUTRAL_COLORS = ['白', '纯白', '米白', '奶白', '米', '浅米', '灰', '浅灰', '深灰', '黑', '卡其', '杏', '燕麦', '藏青'];
const WARM_COLORS = ['米', '浅米', '棕', '中棕', '深棕', '卡其', '驼', '红', '酒红', '橘', '橙', '黄', '燕麦', '奶白', '米白'];
const COOL_COLORS = ['蓝', '中蓝', '深蓝', '浅蓝', '藏青', '绿', '浅绿', '橄榄', '灰', '深灰', '浅灰', '紫', '青'];

const SCENE_KEYWORDS: Array<{ keywords: string[]; scenes: string[]; styles: string[]; categories?: Category[] }> = [
  { keywords: ['课堂', '上课', '自习', '图书馆', '学习'], scenes: ['学习'], styles: ['简约风', '学院风'] },
  { keywords: ['上班', '通勤', '汇报', '面试', '会议', '办公', '正式', '写字楼', '西装'], scenes: ['上班'], styles: ['优雅风', '简约风', '学院风'] },
  { keywords: ['约会'], scenes: ['约会'], styles: ['复古风', '简约风', '优雅风', '甜美风'] },
  { keywords: ['聚会', '聚餐', '逛街', '朋友', '出行', '街区', '周末'], scenes: ['朋友聚会'], styles: ['简约风', '街头风', '复古风', '运动休闲风'] },
  { keywords: ['运动', '健身', '跑步', '球场', '瑜伽'], scenes: ['运动健身', '户外'], styles: ['运动休闲风', '简约风', '街头风'] },
  { keywords: ['户外', '郊游', '露营', '徒步', '旅行'], scenes: ['户外'], styles: ['运动休闲风', '街头风', '复古风'] }
];

const COMFORT_SHOES_WORDS = ['运动', '球鞋', '小白鞋', '帆布', '休闲', '跑鞋', '平底'];
const FORMAL_SHOES_WORDS = ['乐福', '皮鞋', '德比', '牛津', '高跟', '靴'];

function garmentText(garment: Garment): string {
  return [
    garment.name,
    garment.color,
    garment.fit,
    garment.material ?? '',
    garment.description,
    ...garment.styleTags,
    ...garment.sceneTags,
    ...garment.styleOther,
    ...garment.sceneOther
  ]
    .join(' ')
    .toLowerCase();
}

function isNeutral(color: string): boolean {
  return NEUTRAL_COLORS.some(word => color.includes(word));
}

function colorHarmonyScore(items: Garment[]): number {
  const colors = items.map(item => item.color).filter(Boolean);
  if (colors.length <= 1) return 1;
  const uniqueColors = new Set(colors);
  const neutralCount = colors.filter(isNeutral).length;
  const hasWarm = colors.some(c => WARM_COLORS.some(w => c.includes(w)));
  const hasCool = colors.some(c => COOL_COLORS.some(w => c.includes(w)));

  let score = 0;
  // 主色 + 中性色通常最耐看，避免过多高饱和撞色。
  if (neutralCount >= 1) score += 2.2;
  if (neutralCount >= 2) score += 1.0;
  if (uniqueColors.size >= 2 && uniqueColors.size <= 3) score += 1.4;
  if (uniqueColors.size === 1) score -= 0.4;
  if (hasWarm && hasCool && neutralCount === 0) score -= 0.8;
  return score;
}

function targetWarmth(apparentTemperature?: number): { level: 'warm' | 'medium' | 'light'; needOuterwear: boolean } {
  if (apparentTemperature === undefined || !Number.isFinite(apparentTemperature)) {
    return { level: 'medium', needOuterwear: false };
  }
  if (apparentTemperature < 15) return { level: 'warm', needOuterwear: true };
  if (apparentTemperature < 23) return { level: 'medium', needOuterwear: false };
  return { level: 'light', needOuterwear: false };
}

function extractTokens(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const pieces = cleaned
    .split(/[\s,，。；;、!！?？/（）()【】\[\]]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 2);
  const colors = [...NEUTRAL_COLORS, ...WARM_COLORS, ...COOL_COLORS].filter(word => cleaned.includes(word));
  const extra = ['直筒', '宽松', '修身', '显瘦', '百搭', '简约', '舒适', '步行', '走路', '浅色', '深色', '叠穿', '正式', '休闲', '保暖', '透气', '轻便', '风衣', '针织', '毛衣', '衬衫', '牛仔', '西装', '西裤', '夹克', '连衣裙', '运动鞋', '乐福鞋', '小白鞋', '德比鞋', '暖中性', '低饱和'].filter(
    word => cleaned.includes(word)
  );
  return [...new Set([...pieces, ...colors, ...extra])];
}

function parseConditionSignals(conditions: AIRecommendationConditions) {
  const wantedStyles = new Set<string>(conditions.preference?.styleTags ?? []);
  const wantedScenes = new Set<string>();
  const positiveTextParts: string[] = [...(conditions.referenceTones ?? [])];
  const negativeTextParts: string[] = [];

  if (conditions.preference?.text) positiveTextParts.push(positivePart(conditions.preference.text));

  if (typeof conditions.scene === 'string') {
    if (conditions.scene.trim()) positiveTextParts.push(positivePart(conditions.scene.trim()));
  } else if (conditions.scene) {
    if (conditions.scene.selected) wantedScenes.add(conditions.scene.selected);
    if (conditions.scene.custom) positiveTextParts.push(positivePart(conditions.scene.custom));
  }

  for (const entry of conditions.memory ?? []) {
    if (entry.includes('/dislike') || entry.includes('不喜欢') || entry.includes('不想要')) {
      negativeTextParts.push(entry);
    } else {
      positiveTextParts.push(entry);
    }
  }

  for (const fb of conditions.feedback ?? []) {
    if (fb.choice === 'dislike' && !/想换|希望|想要|改成|换成/.test(fb.reason)) {
      negativeTextParts.push(fb.reason);
    } else {
      positiveTextParts.push(fb.reason);
    }
  }

  const positiveCombined = positiveTextParts.join(' ');
  const negativeCombined = negativeTextParts.join(' ');

  for (const rule of SCENE_KEYWORDS) {
    if (rule.keywords.some(keyword => positiveCombined.includes(keyword))) {
      if (typeof conditions.scene === 'string' || !conditions.scene?.selected) {
        for (const s of rule.scenes) wantedScenes.add(s);
      }
      for (const st of rule.styles) wantedStyles.add(st);
    }
  }

  return {
    wantedStyles,
    wantedScenes,
    positiveTokens: extractTokens(positiveCombined),
    negativeTokens: extractTokens(negativeCombined),
    positiveCombined,
    negativeCombined
  };
}

function scoreGarment(
  garment: Garment,
  conditions: AIRecommendationConditions,
  signals: ReturnType<typeof parseConditionSignals>
): number {
  let score = 0;
  const text = garmentText(garment);
  const warmthTarget = targetWarmth(conditions.weather?.apparentTemperature);

  // 1. 体感温度匹配（鞋履不强绑定厚薄，其余单品优先贴合体感温度）
  if (garment.category !== 'shoes') {
    if (garment.warmth === warmthTarget.level) score += 4.0;
    else if (garment.warmth === 'medium') score += 1.5;
    else if (garment.warmth === 'unknown') score += 0.2;
    else score -= 1.5;
  }

  // 2. 风格标签匹配
  for (const style of signals.wantedStyles) {
    if (garment.styleTags.includes(style)) score += 3.5;
  }

  // 3. 场景标签匹配
  for (const scene of signals.wantedScenes) {
    if (garment.sceneTags.includes(scene)) score += 3.2;
  }

  // 4. 正向关键词与长期偏好/本次文字匹配
  for (const token of signals.positiveTokens) {
    if (text.includes(token.toLowerCase())) score += 2.2;
  }
  if (signals.positiveCombined.includes('浅色') && ['白', '奶白', '米', '浅'].some(w => garment.color.includes(w))) {
    score += 2.4;
  }
  if (signals.positiveCombined.includes('深色') && ['黑', '深', '藏青', '棕'].some(w => garment.color.includes(w))) {
    score += 2.4;
  }
  if (
    garment.category === 'shoes' &&
    ['步行', '走路', '舒适', '轻便', '运动'].some(w => signals.positiveCombined.includes(w)) &&
    COMFORT_SHOES_WORDS.some(w => text.includes(w))
  ) {
    score += 4.5;
  }
  if (
    garment.category === 'shoes' &&
    ['正式', '上班', '汇报', '优雅', '学院'].some(w => signals.positiveCombined.includes(w)) &&
    FORMAL_SHOES_WORDS.some(w => text.includes(w))
  ) {
    score += 3.5;
  }

  // 5. 负向关键词 / 不喜欢反馈降权
  for (const token of signals.negativeTokens) {
    if (text.includes(token.toLowerCase())) score -= 3.8;
  }
  if (signals.negativeCombined.includes('太热') && garment.warmth === 'warm') score -= 4.0;
  if (signals.negativeCombined.includes('太冷') && garment.warmth === 'light') score -= 4.0;

  if (garment.category === 'shoes' && walkingRelevant(conditions)) {
    const walking = conditions.walking?.find(note => note.id === garment.id);
    if (walking) score += walking.fit === 'comfortable' ? 15 : -40;
  }
  return score;
}

function* enumerateValidOutfits(wardrobe: Garment[], needOuterwear: boolean, allowOuterwear: boolean): Generator<Garment[]> {
  const byCategory = (category: Category) => wardrobe.filter(item => item.category === category);
  const tops = byCategory('top');
  const bottoms = byCategory('bottom');
  const dresses = byCategory('dress');
  const shoes = byCategory('shoes');
  const outerwear = byCategory('outerwear');

  const allowCoat = outerwear.length > 0 && allowOuterwear;
  function* layers(base: Garment[]) {
    if (!needOuterwear || !allowCoat) yield base;
    if (allowCoat) {
      for (const coat of outerwear) yield [...base, coat];
    }
  }
  for (const top of tops) {
    for (const bottom of bottoms) {
      for (const shoe of shoes) yield* layers([top, bottom, shoe]);
    }
  }
  for (const dress of dresses) {
    for (const shoe of shoes) yield* layers([dress, shoe]);
  }
}

function buildOutfitReason(
  items: Garment[],
  conditions: AIRecommendationConditions,
  signals: ReturnType<typeof parseConditionSignals>,
  operation?: AIRecommendationInput['operation'],
  replacedName?: string
): string {
  const parts: string[] = [];
  const feedback = conditions.feedback?.at(-1);
  if (operation?.kind === 'swap-item') {
    const added = items.find(item => !operation.currentGarmentIds.includes(item.id));
    if (added) parts.push((replacedName ? '将「' + replacedName + '」换成' : '已换成') + '「' + added.name + '」，其余单品不变。');
  } else if (operation?.kind === 'feedback-swap' && feedback?.reason) {
    parts.push('参考了你刚才的反馈「' + feedback.reason.slice(0, 70) + '」。');
  }
  const key = combinationKey(items.map(item => item.id));
  const note = makeRotation(conditions.rotation,conditions.weather?.apparentTemperature).reason(items);
  if (note) parts.push(note);
  const opinion = conditions.outfitFeedback?.find(r => combinationKey(r.garmentIds) === key);
  if (opinion?.choice === 'like') parts.push('这套组合你之前标过喜欢。');
  if (opinion?.choice === 'dislike') parts.push('这套组合你之前标过不喜欢，可以调整条件再选。');
  const coat = items.find(item => item.category === 'outerwear');
  if (conditions.weather) {
    const { city, apparentTemperature, source } = conditions.weather;
    parts.push(city + (source === 'example' ? '示例天气' : '') + '体感 ' + Math.round(apparentTemperature) + '°C，' +
      (coat ? '搭配' + coat.name + '，进室内可以脱下。' : apparentTemperature < 15 ? '这套没有外套，出门前请留意保暖。' : '这套没加外套。'));
  }
  const walk = walkingRelevant(conditions) && conditions.walking?.find(n => items.some(item => item.id === n.id));
  if (walk) parts.push(walk.fit === 'comfortable' ? '你记过这双鞋适合走路。' : '你记过这双鞋会磨脚，长时间步行前建议换鞋。');
  const scene = typeof conditions.scene === 'string' ? conditions.scene : conditions.scene?.selected;
  const matching = scene && items.find(item => item.sceneTags.includes(scene));
  if (matching) parts.push('「' + matching.name + '」标过适合' + scene + '。');
  const styles = [...signals.wantedStyles].filter(s => items.some(item => item.styleTags.includes(s)));
  if (styles.length) parts.push('选了带' + styles.slice(0, 2).join('、') + '标签的单品。');
  const colors = [...new Set(items.map(item => item.color).filter(color => color && color !== '不确定'))];
  if (colors.length > 1) parts.push('用' + colors[0] + '搭' + colors[1] + '，' +
    (colors.some(isNeutral) ? '以中性色衔接。' : '保留色彩对比。'));
  if (!parts.length) parts.push('从可用衣物里选出了' + items.map(item => item.name).join('、') + '。');
  return parts.join('').slice(0,1000);
}

/**
 * 执行本地免 Key 智能搭配。
 */
export function recommendLocally(input: AIRecommendationInput): AIRecommendationResult {
  const { conditions, operation } = input;
  const { eligible: wardrobe, selection, seen, validate, modelConditions } = planChoices(input);
  // 组合评价只影响同一整套的排序。先满足本次固定/排除，再考虑喜好。
  const ratings = new Map(modelConditions.outfitFeedback?.map(r => [
    combinationKey(r.garmentIds), r.choice === 'like' ? 2.5 : -9
  ]));
  const signals = parseConditionSignals(conditions);
  const rotation = makeRotation(modelConditions.rotation,conditions.weather?.apparentTemperature);
  const warmth = targetWarmth(conditions.weather?.apparentTemperature);

  // 1. 指定单件替换：严格冻结其余单品，仅在 targetCategory 中选择非当前单品的最佳替代。
  if (operation?.kind === 'swap-item') {
    const keptIds = operation.currentGarmentIds.filter(id => id !== operation.targetGarmentId);
    const alternatives = wardrobe.filter(
      item => item.category === operation.targetCategory && !operation.currentGarmentIds.includes(item.id)
    );
    const byId = new Map(wardrobe.map(item => [item.id, item]));
    const keptGarmentColors = [
      ...keptIds.map(id => byId.get(id)).filter((item): item is Garment => Boolean(item)),
      ...(operation.keptGarments ?? []).map(s => ({
        id: s.id,
        name: s.name,
        category: s.category,
        color: s.color,
        warmth: 'unknown' as const,
        fit: '不确定',
        styleTags: [],
        sceneTags: [],
        styleOther: [],
        sceneOther: [],
        description: '',
        imageId: s.imageId,
        sourceType: 'manual' as const,
        revision: 1,
        createdAt: '',
        updatedAt: ''
      }))
    ];
    const dedupKept = Array.from(new Map(keptGarmentColors.map(g => [g.id, g])).values());
    const replacedName = byId.get(operation.targetGarmentId)?.name;

    const ranked = alternatives
      .map(candidate => ({
        candidate,
        score:
          scoreGarment(candidate, conditions, signals) + rotation.score(candidate) +
          rotation.combination([...dedupKept,candidate]) +
          colorHarmonyScore([...dedupKept, candidate]) +
          (ratings.get(combinationKey([...dedupKept.map(g => g.id),candidate.id])) ?? 0)
      }))
      .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));

    const chosen = ranked[0].candidate;
    const nextIds = operation.currentGarmentIds.map(id => (id === operation.targetGarmentId ? chosen.id : id));
    const displayItems = nextIds
      .map(id => byId.get(id) ?? dedupKept.find(g => g.id === id))
      .filter((item): item is Garment => Boolean(item));

    validate(nextIds);
    return {
      garmentIds: nextIds,
      reason: buildOutfitReason(displayItems, conditions, signals, operation, replacedName),
      knowledgeVersion: 'local-smart-v1'
    };
  }

  // 2. 新一轮生成 / 整套更换 / 反馈后更换
  const currentIdSet = new Set(operation?.currentGarmentIds ?? []);
  const latestFeedback = conditions.feedback?.[conditions.feedback.length - 1];

  // 单件分数与组合无关。逐个比较，只保留最佳候选，平分时沿用原有 ID 排序。
  const scores = new Map(wardrobe.map(item => [item, scoreGarment(item, conditions, signals) + rotation.score(item)]));
  const wantsLayering = ['叠穿', '外套', '风衣', '西装', '夹克'].some(word => signals.positiveCombined.includes(word));
  type Candidate = { items: Garment[]; key: string; score: number };
  let best: Candidate | undefined;
  const pinnedCoat = wardrobe.some(item => item.category === 'outerwear' && selection.keep.includes(item.id));
  const allowCoat = pinnedCoat || wantsLayering || (conditions.weather?.apparentTemperature ?? 20) < 24;
  // 每类先比较评分靠前的单品，避免 200 件衣物一次遍历数百万种组合。
  // 如果这一组都看过了，再扩大范围，不能把候选截断误报为「没有更多」。
  const ranked = [...wardrobe].sort((a, b) => scores.get(b)! - scores.get(a)! || a.id.localeCompare(b.id));
  for (let limit = 9; !best; limit *= 2) {
    const counts = new Map<Category, number>();
    const shortlist = ranked.filter(g => {
      const count = (counts.get(g.category) ?? 0) + 1;
      counts.set(g.category, count);
      return count <= limit;
    });
    for (const items of enumerateValidOutfits(shortlist, warmth.needOuterwear || pinnedCoat, allowCoat)) {
      const key = combinationKey(items.map(item => item.id));
      if (seen.has(key)) continue;
      const baseScore =
        items.reduce((sum, item) => sum + scores.get(item)!, 0) / items.length +
        colorHarmonyScore(items);

      // 温差与外套数量微调：非寒冷天气默认不强制套外套，除非用户明确提到叠穿/外套/风衣/西装/夹克。
      const hasCoat = items.some(item => item.category === 'outerwear');
      let coatBonus = 0;
      if (warmth.needOuterwear) {
        coatBonus = hasCoat ? 2.8 : -2.0;
      } else if (wantsLayering) {
        coatBonus = hasCoat ? 3.2 : -0.8;
      } else if (conditions.weather && conditions.weather.apparentTemperature >= 21) {
        coatBonus = hasCoat ? -2.2 : 0.8;
      }

      // 换一套/反馈重搭时，鼓励与当前套有明显差异。
      let diversityBonus = 0;
      if (operation) {
        const overlap = items.filter(item => currentIdSet.has(item.id)).length;
        diversityBonus = -overlap * (latestFeedback?.choice === 'dislike' ? 1.8 : 0.9);
      }

      const score = baseScore + rotation.combination(items) + coatBonus + diversityBonus + (ratings.get(key) ?? 0);
      if (!best || score > best.score || (score === best.score && key.localeCompare(best.key) < 0)) {
        best = { items, key, score };
      }
    }
    if (shortlist.length === ranked.length) break;
  }
  if (!best) throw new ChoiceError('符合条件的搭配都看过了。可以回看本轮，或调整条件重新生成。', 'NO_ALTERNATIVE');
  const garmentIds = best.items.map(item => item.id);
  validate(garmentIds);
  return {
    garmentIds,
    reason: buildOutfitReason(best.items, conditions, signals, operation),
    knowledgeVersion: 'local-smart-v1'
  };
}
