import { z } from 'zod';
import { categorySchema, type Category, type Garment } from '@/modules/wardrobe';
import type { AIRecommendationConditions, AIRecommendationInput } from './ai-client';

// 空条件不写入旧草稿。单品按 ID 识别，类别单独存，之后新增的同类单品也会被排除。
const id = z.string().trim().min(1).max(100);
export const selectionSchema = z.object({
  keep: z.array(id).max(4),
  avoid: z.array(id).max(200),
  avoidCategories: z.array(categorySchema).max(5)
}).strict();
export type Selection = z.infer<typeof selectionSchema>;
export const walkingSchema = z.object({ id, fit: z.enum(['comfortable', 'rubs']) }).strict();
export type WalkingNote = z.infer<typeof walkingSchema>;
export const homeDraftSchema = z.object({
  text: z.string().max(500),
  selection: selectionSchema.optional()
}).strict();
export type HomeDraft = z.infer<typeof homeDraftSchema>;
export const emptySelection = (): Selection => ({ keep: [], avoid: [], avoidCategories: [] });
export const hasSelection = (s?: Selection) => !!s && !!(s.keep.length || s.avoid.length || s.avoidCategories.length);
export const categoryNames: Record<Category, string> = {
  top: '上衣', bottom: '下装', dress: '连衣裙', shoes: '鞋履', outerwear: '外套'
};
export const combinationKey = (ids: readonly string[]) => JSON.stringify([...ids].sort());

export class ChoiceError extends Error {
  constructor(message: string, readonly code = 'CONDITION_CONFLICT') {
    super(message);
    this.name = 'ChoiceError';
  }
}

type Piece = Pick<Garment, 'id' | 'category' | 'name' | 'color'>;
const clean = (text: string) => text.toLowerCase().replace(/[\s的色「」“”]/g, '');
const groups: Record<string, Category> = {
  上衣: 'top', 上装: 'top', 下装: 'bottom', 裤装: 'bottom', 外套: 'outerwear', 外搭: 'outerwear',
  连衣裙: 'dress', 鞋: 'shoes', 鞋子: 'shoes', 鞋履: 'shoes'
};
const nouns = ['小白鞋', '运动鞋', '乐福鞋', '德比鞋', '帆布鞋', '跑鞋', '高跟鞋', '皮鞋', '靴子', '凉鞋', '球鞋',
  '西装外套', '衬衫', '卫衣', 't恤', '针织衫', '毛衣', '风衣', '西装', '夹克', '大衣', '羽绒服',
  '牛仔裤', '西裤', '长裤', '短裤', '半身裙', '短裙', '长裙', '裙子', '裤子', ...Object.keys(groups)];
const colorWord = /^(藏青|卡其|深蓝|浅蓝|深灰|浅灰|奶白|米白|深棕|浅绿|橄榄绿|黑|白|灰|红|黄|绿|蓝|紫|米|棕|橙|粉)/;

// 只把明确指向衣物的短句变成约束。诸如「不要太正式」不硬套成某件衣物，也不从历史记忆推断禁穿。
function matches(phrase: string, pieces: Piece[]) {
  const word = clean(phrase).replace(/^(这件|那件|这双|那双|一件|一双|任何|所有|穿|用|选)/, '');
  const exact = pieces.filter(item => clean(item.name) === word);
  const shade = word.match(colorWord)?.[0] ?? '';
  const noun = word.slice(shade.length);
  // 具体名称优先，泛称（包括「白鞋」「小白鞋」）仍按范围匹配。
  if (exact.length && noun && !nouns.includes(noun)) return exact;
  if (!shade && !nouns.includes(noun)) return [];
  if (noun && !nouns.includes(noun) && !pieces.some(g => clean(g.name).includes(noun))) return [];
  return pieces.filter(item => {
    const name = clean(item.name);
    if (shade && !clean(item.color).includes(shade) && !name.includes(shade)) return false;
    if (!noun) return true;
    if (Object.hasOwn(groups, noun)) return item.category === groups[noun];
    if (noun === '小白鞋') return item.category === 'shoes' && (name.includes('小白鞋') || (item.color.includes('白') && /运动鞋|球鞋|帆布鞋|休闲鞋|板鞋/.test(name)));
    if (noun === '裤子' || noun === '裙子' || noun === '靴子') return name.includes(noun[0]);
    return name.includes(noun);
  });
}

const verbs = '不想穿|不想要|不要穿?|不穿|不选|不用|别穿|别搭|排除|避开|一定要穿|必须穿|固定|只穿|想穿|要穿';
const instruction = new RegExp('(' + verbs + ')([^,，。；;！!？?\\n]+?)(?=' + verbs + '|[,，。；;！!？?\\n]|$)', 'g');
const negative = /^(不|别|排除|避开)/;
export function positivePart(text: string) {
  return text.replace(instruction, (all, prefix: string) => negative.test(prefix) ? ' ' : all);
}
export function explicitText(conditions: AIRecommendationConditions) {
  const scene = conditions.scene;
  return [conditions.preference?.text, typeof scene === 'string' ? scene : scene?.custom].filter(Boolean).join('，');
}
export function walkingRelevant(conditions: AIRecommendationConditions) {
  return /步行|走路|走很久|逛街|徒步|久站|暴走|走很多|散步|通勤/.test(positivePart(explicitText(conditions)));
}

export function resolveSelection(pieces: Piece[], conditions: AIRecommendationConditions): Selection {
  const seed = conditions.selection ?? emptySelection();
  const keep = new Set(seed.keep);
  const avoid = new Set(seed.avoid);
  const avoidCategories = new Set(seed.avoidCategories);
  for (const [, prefix, phrase] of explicitText(conditions).matchAll(instruction)) {
    const exclude = negative.test(prefix);
    for (const part of phrase.split(/、|或者|以及|和|或/)) {
      const word = clean(part).split(/去|来上班|出门|参加|上班|通勤|开会|就好|可以吗|了$|吧$|哦$|谢谢|搭配|配上/)[0];
      if (!word) continue;
      if (exclude && Object.hasOwn(groups, word)) {
        avoidCategories.add(groups[word]);
        continue;
      }
      const found = matches(word, pieces);
      if (exclude) {
        for (const g of found) avoid.add(g.id);
      } else if (found.length === 1) {
        keep.add(found[0].id);
      } else if (found.length > 1 && !found.some(g => keep.has(g.id))) {
        throw new ChoiceError('「' + part.trim() + '」匹配到多件，请在单品里固定其中一件。');
      } else if (!found.length && (nouns.some(n => word === n || word.slice(word.match(colorWord)?.[0].length ?? 0) === n) || /^(一定要穿|必须穿|固定|只穿)$/.test(prefix))) {
        throw new ChoiceError('没有可用的「' + part.trim() + '」，请检查暂停状态或修改要求。');
      }
    }
  }
  return { keep: [...keep], avoid: [...avoid], avoidCategories: [...avoidCategories] };
}

export function completeOutfit(items: Pick<Garment, 'category'>[]) {
  const slots = new Set(items.map(g => g.category));
  return slots.size === items.length && slots.has('shoes') &&
    (slots.has('dress') ? !slots.has('top') && !slots.has('bottom') : slots.has('top') && slots.has('bottom'));
}

export function missingPieces(items: Pick<Garment, 'category'>[]) {
  const slots = new Set(items.map(g => g.category));
  const missing = [];
  if (!slots.has('dress')) {
    if (!slots.has('top') && !slots.has('bottom')) missing.push('上衣和下装（或连衣裙）');
    else if (!slots.has('top')) missing.push('上衣或连衣裙');
    else if (!slots.has('bottom')) missing.push('下装或连衣裙');
  }
  if (!slots.has('shoes')) missing.push('鞋履');
  return missing.join('、');
}

export function checkChoiceLimits(wardrobeCount: number, seenCount = 0) {
  if (wardrobeCount > 200) throw new ChoiceError('一次最多比较 200 件可用单品，请先暂停一部分单品。');
  if (seenCount > 1000) throw new ChoiceError('本轮已看过 1000 套，请重新生成开启新一轮。');
}

export function planChoices(input: AIRecommendationInput) {
  const { wardrobe, conditions, operation } = input;
  checkChoiceLimits(wardrobe.length, input.seen?.length);
  const swap = operation?.kind === 'swap-item' ? operation : undefined;
  const pieces = new Map<string, Piece>(wardrobe.map(g => [g.id, g]));
  if (pieces.size !== wardrobe.length) throw new ChoiceError('衣橱中有重复单品，请刷新后重试。');
  if (operation && new Set(operation.currentGarmentIds).size !== operation.currentGarmentIds.length) throw new ChoiceError('当前搭配中有重复单品。');
  if (swap) {
    const target = pieces.get(swap.targetGarmentId);
    if (!swap.currentGarmentIds.includes(swap.targetGarmentId) || (target && target.category !== swap.targetCategory)) {
      throw new ChoiceError('待换的单品与原位置不一致，请重新生成。');
    }
    for (const kept of swap.keptGarments ?? []) pieces.set(kept.id, kept);
  }
  const selection = resolveSelection([...pieces.values()], conditions);
  const forbidden = (g: Piece) => selection.avoid.includes(g.id) || selection.avoidCategories.includes(g.category);
  const fixed = new Map<Category, string>();
  for (const id of selection.keep) {
    const piece = pieces.get(id);
    if (!piece) throw new ChoiceError('固定的单品已暂停或移出衣橱，请解除固定或恢复单品。');
    if (forbidden(piece)) throw new ChoiceError('「' + piece.name + '」同时被固定和排除，请去掉其中一个条件。');
    if (fixed.has(piece.category)) throw new ChoiceError('一套只能固定一件' + categoryNames[piece.category] + '，请保留其中一件。');
    if (id === swap?.targetGarmentId) throw new ChoiceError('「' + piece.name + '」已固定，请先解除固定并重新生成。');
    fixed.set(piece.category, id);
  }
  if (fixed.has('dress') && (fixed.has('top') || fixed.has('bottom'))) throw new ChoiceError('连衣裙与上衣、下装不能同时固定，请选一种穿法。');
  const eligible = wardrobe.filter(g => !forbidden(g) &&
    (!fixed.has(g.category) || fixed.get(g.category) === g.id) &&
    !(fixed.has('dress') && (g.category === 'top' || g.category === 'bottom')) &&
    !((fixed.has('top') || fixed.has('bottom')) && g.category === 'dress'));
  if (swap) {
    const frozen = swap.currentGarmentIds.filter(id => id !== swap.targetGarmentId).map(id => pieces.get(id));
    if (frozen.some(g => !g || forbidden(g) || (fixed.has(g.category) && fixed.get(g.category) !== g.id)) ||
        !completeOutfit([...frozen as Piece[], { category: swap.targetCategory }])) {
      throw new ChoiceError('保留的位置与本次要求不一致，请改用整套生成。');
    }
    if (!eligible.some(g => g.category === swap.targetCategory && !swap.currentGarmentIds.includes(g.id))) {
      throw new ChoiceError('没有其他可用的' + categoryNames[swap.targetCategory] + '，请放宽排除条件或补充单品。', 'NO_ALTERNATIVE');
    }
  } else {
    const missing = missingPieces(eligible);
    if (missing) throw new ChoiceError('还缺可用的' + missing + '。请检查排除和暂停条件，或去衣橱补充。', 'MISSING_PIECES');
  }
  const seen = new Set(swap ? [] : (input.seen ?? []).map(combinationKey));
  if (operation) seen.add(combinationKey(operation.currentGarmentIds));
  // 云端也要先确定存在未看过的组合，避免所有可能都看过后仍发起付费请求。
  if (!swap && seen.size) {
    const count = (category: Category) => eligible.filter(g => g.category === category).length;
    const total = (count('top') * count('bottom') + count('dress')) * count('shoes') *
      (count('outerwear') + (fixed.has('outerwear') ? 0 : 1));
    if (total <= seen.size) {
      const byId = new Map(eligible.map(g => [g.id,g]));
      let viewed = 0;
      for (const key of seen) {
        const ids = JSON.parse(key) as string[];
        const items = ids.map(id => byId.get(id));
        if (items.every(g => g !== undefined) && completeOutfit(items) && selection.keep.every(id => ids.includes(id))) viewed++;
      }
      if (viewed >= total) throw new ChoiceError('符合条件的搭配都看过了。可以回看本轮，或调整条件重新生成。','NO_ALTERNATIVE');
    }
  }
  const allowed = new Map<string, Piece>(eligible.map(g => [g.id, g]));
  for (const kept of swap?.keptGarments ?? []) allowed.set(kept.id, kept);
  function validate(ids: string[]) {
    const items = ids.map(id => allowed.get(id));
    if (items.some(g => !g) || new Set(ids).size !== ids.length || !completeOutfit(items as Piece[])) {
      throw new ChoiceError('返回的搭配不完整或包含不可用单品，请重试。', 'INVALID_OUTFIT');
    }
    if (selection.keep.some(id => !ids.includes(id))) throw new ChoiceError('搭配漏掉了固定单品，请重试。', 'INVALID_OUTFIT');
    if (swap) {
      const frozen = swap.currentGarmentIds.filter(id => id !== swap.targetGarmentId);
      const added = ids.filter(id => !frozen.includes(id));
      if (!frozen.every(id => ids.includes(id)) || added.length !== 1 ||
        swap.currentGarmentIds.includes(added[0]) || allowed.get(added[0])?.category !== swap.targetCategory)
        throw new ChoiceError('单件替换不能改动其他位置。', 'INVALID_OUTFIT');
    }
    if (seen.has(combinationKey(ids))) throw new ChoiceError('这套本轮已经看过，请重试或调整条件。', 'REPEAT_OUTFIT');
  }
  const modelConditions: AIRecommendationConditions = { ...conditions };
  if (hasSelection(selection)) modelConditions.selection = selection;
  if (conditions.outfitFeedback) {
    const reviewed = new Set<string>();
    const catalog = new Map(wardrobe.map(g => [g.id,g]));
    const relevant = conditions.outfitFeedback.filter(({garmentIds:ids}) => {
      const key = combinationKey(ids);
      const entries = ids.map(id => catalog.get(id));
      if (reviewed.has(key) || entries.some(g => !g) || !completeOutfit(entries as Piece[]))
        throw new ChoiceError('历史评价须对应可用衣橱里的一套完整搭配。');
      reviewed.add(key);
      return ids.every(id => allowed.has(id)) && selection.keep.every(id => ids.includes(id));
    });
    if (relevant.length) modelConditions.outfitFeedback = relevant;
    else delete modelConditions.outfitFeedback;
  }
  if (conditions.rotation) {
    const {items, pairs, mode} = conditions.rotation;
    if (items.some(s => !wardrobe.some(g=>g.id === s.id))) throw new ChoiceError('穿着统计与候选衣橱不匹配，请刷新。');
    const ids = new Set(eligible.map(g=>g.id));
    const filtered = items.filter(s => ids.has(s.id));
    if (filtered.length) modelConditions.rotation = {
      mode, items:filtered, pairs:pairs.filter(p=>ids.has(p.a) && ids.has(p.b))
    };
    else delete modelConditions.rotation;
  }
  if (conditions.walking) {
    const shoes = new Set(eligible.filter(item => item.category === 'shoes').map(item => item.id));
    const relevant = conditions.walking.filter(note => shoes.has(note.id));
    if (relevant.length && walkingRelevant(conditions)) modelConditions.walking = relevant;
    else delete modelConditions.walking;
  }
  return { eligible, selection, seen, validate, modelConditions };
}
