/**
 * WearWise 免 Key 本地智能搭配引擎（供 GitHub Pages 静态在线体验版使用）。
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

const NEUTRAL_COLORS = ['白', '纯白', '米白', '奶白', '米', '浅米', '灰', '浅灰', '深灰', '黑', '卡其', '杏', '燕麦', '藏青'];
const WARM_COLORS = ['米', '浅米', '棕', '中棕', '深棕', '卡其', '驼', '红', '酒红', '橘', '橙', '黄', '燕麦', '奶白', '米白'];
const COOL_COLORS = ['蓝', '中蓝', '深蓝', '浅蓝', '藏青', '绿', '浅绿', '橄榄', '灰', '深灰', '浅灰', '紫', '青'];

const SCENE_KEYWORDS: Array<{ keywords: string[]; scenes: string[]; styles: string[]; categories?: Category[] }> = [
  { keywords: ['汇报', '课堂', '上课', '自习', '图书馆', '学习'], scenes: ['学习'], styles: ['简约风', '学院风'] },
  { keywords: ['上班', '通勤', '面试', '会议', '办公', '正式', '写字楼', '西装'], scenes: ['上班'], styles: ['优雅风', '简约风', '学院风'] },
  { keywords: ['约会', '晚餐', '看展', '咖啡', '下午茶', '秋日', '散步'], scenes: ['约会', '朋友聚会'], styles: ['复古风', '简约风', '优雅风', '甜美风'] },
  { keywords: ['聚会', '聚餐', '逛街', '朋友', '出行', '街区', '周末'], scenes: ['朋友聚会'], styles: ['简约风', '街头风', '复古风', '运动休闲风'] },
  { keywords: ['运动', '健身', '跑步', '球场', '瑜伽'], scenes: ['运动健身', '户外'], styles: ['运动休闲风', '简约风', '街头风'] },
  { keywords: ['户外', '郊游', '露营', '徒步', '旅行'], scenes: ['户外'], styles: ['运动休闲风', '街头风', '复古风'] }
];

const COMFORT_SHOES_WORDS = ['运动', '球鞋', '小白鞋', '帆布', '休闲', '跑鞋', '平底'];
const FORMAL_SHOES_WORDS = ['乐福', '皮鞋', '德比', '牛津', '高跟', '靴'];

function normalizeSet(ids: readonly string[]): string {
  return [...ids].sort().join('|');
}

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
  const positiveTextParts: string[] = [];
  const negativeTextParts: string[] = [];

  if (conditions.preference?.text) positiveTextParts.push(conditions.preference.text);

  if (typeof conditions.scene === 'string') {
    if (conditions.scene.trim()) positiveTextParts.push(conditions.scene.trim());
  } else if (conditions.scene) {
    if (conditions.scene.selected) wantedScenes.add(conditions.scene.selected);
    if (conditions.scene.custom) positiveTextParts.push(conditions.scene.custom);
  }

  for (const entry of conditions.memory ?? []) {
    if (entry.includes('/dislike') || entry.includes('不喜欢') || entry.includes('不想要')) {
      negativeTextParts.push(entry);
    } else {
      positiveTextParts.push(entry);
    }
  }

  for (const fb of conditions.feedback ?? []) {
    if (fb.choice === 'dislike') {
      negativeTextParts.push(fb.reason);
    } else {
      positiveTextParts.push(fb.reason);
    }
  }

  const positiveCombined = positiveTextParts.join(' ');
  const negativeCombined = negativeTextParts.join(' ');

  for (const rule of SCENE_KEYWORDS) {
    if (rule.keywords.some(keyword => positiveCombined.includes(keyword))) {
      for (const s of rule.scenes) wantedScenes.add(s);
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

  return score;
}

function enumerateValidOutfits(wardrobe: Garment[], needOuterwear: boolean, apparentTemp?: number): Garment[][] {
  const byCategory = (category: Category) => wardrobe.filter(item => item.category === category);
  const tops = byCategory('top');
  const bottoms = byCategory('bottom');
  const dresses = byCategory('dress');
  const shoes = byCategory('shoes');
  const outerwear = byCategory('outerwear');

  const baseOutfits: Garment[][] = [];
  for (const top of tops) {
    for (const bottom of bottoms) {
      for (const shoe of shoes) {
        baseOutfits.push([top, bottom, shoe]);
      }
    }
  }
  for (const dress of dresses) {
    for (const shoe of shoes) {
      baseOutfits.push([dress, shoe]);
    }
  }

  const all: Garment[][] = [];
  const allowNoCoat = !needOuterwear || outerwear.length === 0;
  const allowCoat = outerwear.length > 0 && (apparentTemp === undefined || apparentTemp < 24);

  for (const base of baseOutfits) {
    if (allowNoCoat) all.push(base);
    if (allowCoat) {
      for (const coat of outerwear) {
        all.push([...base, coat]);
      }
    }
  }

  // 兜底：若温度偏高但用户仍期望更多备选，保证至少有基础组合。
  if (all.length === 0) return baseOutfits;
  return all;
}

function buildOutfitReason(
  items: Garment[],
  conditions: AIRecommendationConditions,
  signals: ReturnType<typeof parseConditionSignals>,
  operation?: AIRecommendationInput['operation'],
  replacedName?: string
): string {
  const names = items.map(item => `${item.color}${item.name.startsWith(item.color) ? item.name.slice(item.color.length) : item.name}`);
  const parts: string[] = [];

  if (operation?.kind === 'swap-item') {
    const newItem = items.find(item => !operation.currentGarmentIds.includes(item.id));
    if (newItem) {
      parts.push(
        `保留其余单品不变，将${replacedName ? `原「${replacedName}」` : '指定位置'}替换为「${newItem.name}」，在色系与风格上与整套自然衔接。`
      );
    }
  } else if (operation?.kind === 'feedback-swap') {
    const latestFeedback = conditions.feedback?.[conditions.feedback.length - 1];
    if (latestFeedback?.reason) {
      parts.push(
        `已结合你的反馈“${latestFeedback.reason}”，为你重新组合「${names.join(' + ')}」。`
      );
    } else {
      parts.push(`已根据你的本轮评价调整为新组合「${names.join(' + ')}」。`);
    }
  } else if (operation?.kind === 'swap-outfit') {
    parts.push(`为你切换一套不同思路的组合：「${names.join(' + ')}」。`);
  } else {
    parts.push(`本次为你搭配「${names.join(' + ')}」。`);
  }

  if (conditions.weather) {
    const temp = Math.round(conditions.weather.apparentTemperature);
    const hasCoat = items.some(item => item.category === 'outerwear');
    parts.push(
      `适配${conditions.weather.city}当前体感约 ${temp}°C 的天气${hasCoat ? '，加入外套方便应对温差' : '，整体轻便透气'}。`
    );
  }

  const tags: string[] = [];
  const hasExplicitScene = typeof conditions.scene === 'string'
    ? Boolean(conditions.scene.trim())
    : Boolean(conditions.scene?.selected || conditions.scene?.custom?.trim());
  if (hasExplicitScene && signals.wantedScenes.size > 0) tags.push(`场景贴合${[...signals.wantedScenes].slice(0, 2).join('/')}`);
  if (conditions.preference && signals.wantedStyles.size > 0) tags.push(`呼应${[...signals.wantedStyles].slice(0, 2).join('/')}`);
  if (conditions.memory && conditions.memory.length > 0) tags.push('已参考你的长期偏好记忆');
  if (tags.length > 0) {
    parts.push(`${tags.join('，')}。`);
  } else {
    parts.push('整体配色干净克制，日常耐看且易于驾驭。');
  }

  return parts.join('');
}

/**
 * 执行本地免 Key 智能搭配。
 */
export function recommendLocally(input: AIRecommendationInput): AIRecommendationResult {
  const { wardrobe, conditions, operation } = input;
  const signals = parseConditionSignals(conditions);
  const warmth = targetWarmth(conditions.weather?.apparentTemperature);

  // 1. 指定单件替换：严格冻结其余单品，仅在 targetCategory 中选择非当前单品的最佳替代。
  if (operation?.kind === 'swap-item') {
    const keptIds = operation.currentGarmentIds.filter(id => id !== operation.targetGarmentId);
    const alternatives = wardrobe.filter(
      item => item.category === operation.targetCategory && !operation.currentGarmentIds.includes(item.id)
    );
    if (alternatives.length === 0) {
      return {
        garmentIds: [...operation.currentGarmentIds],
        reason: '当前衣橱内暂无该品类的其他可用替代单品。',
        knowledgeVersion: 'local-smart-v1'
      };
    }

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
          scoreGarment(candidate, conditions, signals) +
          colorHarmonyScore([...dedupKept, candidate])
      }))
      .sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id));

    const chosen = ranked[0].candidate;
    const nextIds = operation.currentGarmentIds.map(id => (id === operation.targetGarmentId ? chosen.id : id));
    const displayItems = nextIds
      .map(id => byId.get(id) ?? dedupKept.find(g => g.id === id))
      .filter((item): item is Garment => Boolean(item));

    return {
      garmentIds: nextIds,
      reason: buildOutfitReason(displayItems, conditions, signals, operation, replacedName),
      knowledgeVersion: 'local-smart-v1'
    };
  }

  // 2. 新一轮生成 / 整套更换 / 反馈后更换
  const outfits = enumerateValidOutfits(wardrobe, warmth.needOuterwear, conditions.weather?.apparentTemperature);
  if (outfits.length === 0) {
    throw new Error('当前可用衣橱不足以组成完整搭配，需要上衣、下装和鞋，或连衣裙和鞋。');
  }

  const currentKey =
    operation && (operation.kind === 'swap-outfit' || operation.kind === 'feedback-swap')
      ? normalizeSet(operation.currentGarmentIds)
      : null;

  const currentIdSet = new Set(operation?.currentGarmentIds ?? []);
  const latestFeedback = conditions.feedback?.[conditions.feedback.length - 1];

  const ranked = outfits
    .map(items => {
      const key = normalizeSet(items.map(item => item.id));
      const baseScore =
        items.reduce((sum, item) => sum + scoreGarment(item, conditions, signals), 0) / items.length +
        colorHarmonyScore(items);

      // 温差与外套数量微调：非寒冷天气默认不强制套外套，除非用户明确提到叠穿/外套/风衣/西装/夹克。
      const hasCoat = items.some(item => item.category === 'outerwear');
      const wantsLayering = ['叠穿', '外套', '风衣', '西装', '夹克'].some(word => signals.positiveCombined.includes(word));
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
      if (currentKey) {
        const overlap = items.filter(item => currentIdSet.has(item.id)).length;
        diversityBonus = -overlap * (latestFeedback?.choice === 'dislike' ? 1.8 : 0.9);
      }

      return { items, key, score: baseScore + coatBonus + diversityBonus };
    })
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));

  const chosen =
    (currentKey ? ranked.find(entry => entry.key !== currentKey) : ranked[0]) ?? ranked[0];

  return {
    garmentIds: chosen.items.map(item => item.id),
    reason: buildOutfitReason(chosen.items, conditions, signals, operation),
    knowledgeVersion: 'local-smart-v1'
  };
}
