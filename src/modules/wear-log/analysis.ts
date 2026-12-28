import { z } from 'zod';
import { beijingDate, beijingMidnight } from '@/shared/domain/beijing-date';
import type { Garment } from '@/modules/wardrobe';

export const rotationSetting = 'settings.rotation';
export const wearRevision = 'settings.wearRevision';
export const nextWearRevision = () => ({key:wearRevision, value:crypto.randomUUID()});
export const rotationOptions = {
  balanced: '均衡轮换', familiar: '常穿优先', rediscover: '唤醒闲置', off: '不参考记录'
} as const;
export const modeSchema = z.enum(['balanced', 'familiar', 'rediscover', 'off']);
export type RotationMode = z.infer<typeof modeSchema>;
export const idleThreshold = 30;
export interface WearEntry { garmentId: string; date: string }

const id = z.string().trim().min(1).max(100);
const interval = z.number().int().min(0).max(3652059);
const itemSchema = z.object({
  id, week:z.number().int().min(0).max(7), month:z.number().int().min(0).max(30),
  // last 是距上一次实穿的天数。没有记录时仅统计入库时长，不猜测穿过几次。
  last:interval.nullable(), unlogged:interval.optional()
}).strict().refine(({week, month, last, unlogged}) =>
  week <= month && month - week <= 23 &&
  (last === null ? month === 0 && unlogged !== undefined :
    unlogged === undefined && (last < 7) === (week > 0) && (last < 30) === (month > 0) &&
    week <= Math.max(0, 7 - last) && month <= Math.max(0, 30 - last)));
export type WearStat = z.infer<typeof itemSchema>;
export const profileSchema = z.object({
  mode:z.enum(['balanced','familiar','rediscover']),
  items:z.array(itemSchema).min(1).max(200),
  pairs:z.array(z.object({ a:id, b:id, days:z.number().int().min(2).max(30) }).strict()).max(90)
}).strict().refine(({items, pairs}) => {
  const counts = new Map(items.map(item => [item.id,item.month]));
  return counts.size === items.length && pairs.every(({a,b,days}) =>
    a < b && days <= (counts.get(a) ?? 0) && days <= (counts.get(b) ?? 0)) &&
    new Set(pairs.map(({a,b}) => JSON.stringify([a,b]))).size === pairs.length;
});
export type WearProfile = z.infer<typeof profileSchema>;
export const ageInDays = (from:string, to:string) =>
  Math.round((beijingMidnight(to).getTime() - beijingMidnight(from).getTime()) / 86400000);
export function shiftDate(day:string, offset:number) {
  return beijingDate(beijingMidnight(day).getTime() + offset * 86400000);
}
export const isIdle = (s?:WearStat) => !!s && (s.last ?? s.unlogged ?? 0) >= idleThreshold;
export function wearLabel(s:WearStat) {
  if (s.last === null) return isIdle(s) ? '入库 ' + s.unlogged + ' 天，尚无记录' : '还没有实穿记录';
  const last = s.last === 0 ? '今天穿过' : s.last === 1 ? '昨天穿过' : s.last + ' 天前穿过';
  return '近 30 天 ' + s.month + ' 次 · ' + last;
}

// 按日去重，不把计划、衣物创建时间、推荐曝光当成穿着次数。
export function summarizeWear(garments:Pick<Garment,'id'|'createdAt'>[], rows:WearEntry[], today:string) {
  const byId = new Map<string,WearStat>();
  for (const g of garments) {
    byId.set(g.id,{ id:g.id, week:0, month:0, last:null,
      unlogged: Math.max(0,ageInDays(beijingDate(g.createdAt),today)) });
  }
  const byDay = new Map<string,Set<string>>();
  const seen = new Set<string>();
  const confirmed = new Set<string>();
  for (const {garmentId:id,date} of rows) {
    const s = byId.get(id);
    const key = date + ':' + id;
    if (date > today || seen.has(key)) continue;
    seen.add(key);
    const days = ageInDays(date, today);
    if (days < 30) confirmed.add(date);
    if (!s) continue;
    s.last = Math.min(s.last ?? Infinity,days);
    delete s.unlogged;
    if (days >= 30) continue;
    if (days < 7) s.week++;
    s.month++;
    const set = byDay.get(date) ?? new Set<string>();
    set.add(id);
    byDay.set(date,set);
  }
  const pairMap = new Map<string,WearProfile['pairs'][number]>();
  for (const set of byDay.values()) {
    const ids = [...set].sort();
    for (let i=0;i<ids.length;i++) for (let j=i+1;j<ids.length;j++) {
      const a = ids[i], b = ids[j], key = JSON.stringify([a,b]);
      const pair = pairMap.get(key) ?? {a,b,days:0};
      pair.days++;
      pairMap.set(key,pair);
    }
  }
  return {
    byId, days:confirmed.size,
    pairs:[...pairMap.values()].filter(pair => pair.days >= 2),
    idle:[...byId.values()].filter(isIdle).sort((a,b) => (b.last ?? b.unlogged!) - (a.last ?? a.unlogged!)),
    frequent:[...byId.values()].filter(item => item.month > 0).sort((a,b) => b.month-a.month || a.last!-b.last!)
  };
}
export function asProfile(summary:ReturnType<typeof summarizeWear>,mode:RotationMode): WearProfile | undefined {
  if (mode === 'off') return;
  const items = [...summary.byId.values()].filter(s => s.last !== null || isIdle(s));
  if (!items.length) return;
  return {mode,items,pairs:summary.pairs};
}

type Item = Pick<Garment,'id'|'name'|'category'|'warmth'>;
function seasonal(item:Item, temperature?:number) {
  if (temperature === undefined) return true;
  if (temperature >= 24 && (item.category === 'outerwear' || item.warmth === 'warm')) return false;
  return !(temperature < 10 && item.warmth === 'light');
}

/** 在硬条件过滤之后打分。频次对数封顶，避免单件越穿越被推荐。 */
export function makeRotation(profile?:WearProfile,temperature?:number) {
  const stats = new Map(profile?.items.map(s => [s.id,s]));
  const pairScores = new Map(profile?.pairs.map(pair => [JSON.stringify([pair.a,pair.b]), Math.min(pair.days,5)]));
  const mode = profile?.mode;
  function score(item:Item) {
    const s = stats.get(item.id);
    if (!s) return 0;
    const recent = s.last === 0 ? 8 : s.last === 1 ? 6 : s.last === 2 ? 3 : 0;
    const affinity = Math.min(3,Math.log2(1+s.month));
    const inSeason = seasonal(item,temperature);
    if (isIdle(s)) {
      if (!inSeason || mode === 'familiar') return 0;
      const age = s.last ?? s.unlogged!;
      return (mode === 'rediscover' ? 9 : 1.4) + Math.min((age-30)/90,1.3);
    }
    if (!inSeason) return -recent;
    if (mode === 'familiar') return affinity * 3.3 - recent * 0.35;
    return affinity * 0.95 - recent - Math.min(4,Math.max(0,s.week-2)*1.2);
  }
  function combination(items:Item[]) {
    if (!mode) return 0;
    const idle = items.filter(item => isIdle(stats.get(item.id)) && seasonal(item,temperature)).length;
    // 先用一件旧衣搭配熟悉的单品，避免为了消耗闲置而一整套都换成久未穿的衣物。
    let value = mode === 'rediscover' && idle ? 3 - (idle - 1) * 3.5 : 0;
    if (!pairScores.size) return value;
    let bestPair = 0;
    const ids = items.map(g=>g.id).sort();
    for (let i=0;i<ids.length;i++) for(let j=i+1;j<ids.length;j++) {
      bestPair = Math.max(bestPair,pairScores.get(JSON.stringify([ids[i],ids[j]])) ?? 0);
    }
    value += bestPair * (mode === 'familiar' ? 0.35 : 0.08);
    return value;
  }
  function reason(items:Item[]) {
    if (!mode) return '';
    const selected = items.map(item => ({ item, s:stats.get(item.id) })).filter(({s})=>s);
    const idle = selected.find(({item,s}) => isIdle(s) && seasonal(item,temperature));
    const frequent = selected.filter(({s}) => s!.month).sort((a,b)=>b.s!.month-a.s!.month)[0];
    if (mode !== 'familiar' && idle) {
      const {item,s} = idle;
      return '「' + item.name + '」' + (s!.last === null ? '入库 ' + s!.unlogged + ' 天，还没有实穿记录。' : '上次穿是 ' + s!.last + ' 天前。');
    }
    if (mode === 'rediscover') return '这套没有合适的闲置单品，先按其他条件搭配。';
    if (mode === 'familiar') {
      const names = new Map(items.map(item => [item.id,item.name]));
      const pair = profile?.pairs.filter(p=>names.has(p.a)&&names.has(p.b)).sort((a,b)=>b.days-a.days)[0];
      if (pair) return '近 30 天，你把「' + names.get(pair.a) + '」和「' + names.get(pair.b) + '」一起穿了 ' + pair.days + ' 次。';
    }
    if (frequent) return '近 30 天，你穿过「' + frequent.item.name + '」' + frequent.s!.month + ' 次。';
    const logged = selected.find(({s}) => s!.last !== null);
    return logged ? '「' + logged.item.name + '」上次穿是 ' + logged.s!.last + ' 天前。' : '';
  }
  return { score,combination,reason };
}

/** 给第三方的只是优先与降权 ID。日期、次数和共同穿着记录都留在 WearWise。 */
export function modelRotation<T extends { rotation?:WearProfile }>(conditions:T, items:Item[], temperature?:number) {
  const {rotation,...rest} = conditions;
  if (!rotation) return rest;
  const ranking = makeRotation(rotation,temperature);
  const sorted = items.map(item => ({ id:item.id, score:ranking.score(item) })).sort((a,b)=>b.score-a.score);
  const prefer = sorted.filter(s=>s.score > 0).map(s=>s.id);
  const restToday = sorted.filter(s=>s.score < 0).map(s=>s.id);
  return { ...rest, rotationHints:{prefer,restToday} };
}

export function addEvidence<T extends { reason:string; garmentIds:string[] }>(
  result:T, wardrobe:Item[], profile?:WearProfile, temperature?:number
) {
  if (!profile) return result;
  const chosen = wardrobe.filter(g=>result.garmentIds.includes(g.id));
  const note = makeRotation(profile,temperature).reason(chosen);
  return { ...result, reason:(note + result.reason).slice(0,1000) };
}
