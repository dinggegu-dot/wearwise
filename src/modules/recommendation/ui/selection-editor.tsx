'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Ban, Check, Pin, SlidersHorizontal, X } from 'lucide-react';
import { type Category, type Garment, type WardrobeService, availability, categories } from '@/modules/wardrobe';
import { Sheet } from '@/shared/ui/sheet';
import { categoryNames, emptySelection, hasSelection, resolveSelection, type Selection } from '../choices';
import type { AIRecommendationConditions } from '../ai-client';
import { OutfitImage } from './outfit-image';

type Props = {
  items: Garment[];
  selection?: Selection;
  change:(value?: Selection)=>void;
  load:(id:string)=>Promise<Blob|undefined>;
  disabled?: boolean;
  conditions?: AIRecommendationConditions;
};
export function withFixed(selection: Selection | undefined, item: Garment, items: Garment[]): Selection {
  const current = selection ?? emptySelection();
  const keep = current.keep.filter(id => items.find(g => g.id === id)?.category !== item.category);
  return { ...current, keep:[...keep, item.id] };
}

/** 展示当次真正固定的单品。衣橱发生变化时，已保存结果仍能用当时的快照辨认。 */
export function fixedForResult(items: Pick<Garment,'id'|'name'|'category'|'color'>[], conditions: AIRecommendationConditions) {
  try { return resolveSelection(items,conditions).keep; }
  catch { return conditions.selection?.keep ?? []; }
}

export function SelectionSummary({ items, conditions, change }: Pick<Props,'items' | 'conditions'> & { change?: Props['change'] }) {
  const source = conditions?.selection ?? emptySelection();
  let resolved: Selection;
  try { resolved = resolveSelection(items, conditions ?? {}); } catch (error) {
    return <p className="ww-warning">{error instanceof Error ? error.message : '请检查单品要求。'}</p>;
  }
  if (!hasSelection(resolved)) return null;
  const name = (id:string) => items.find(g => g.id === id)?.name ?? '不可用单品';
  return <div className="ww-rules" aria-label={change ? '待应用的单品条件' : '已应用的单品条件'}>
    {(['keep','avoid','avoidCategories'] as const).map(key => resolved[key].map(id => {
      const label = (key === 'keep' ? '固定 ' : '不穿 ') + (key === 'avoidCategories' ? categoryNames[id as Category] : name(id));
      const direct = (source[key] as string[]).includes(id);
      return <span key={key + id} data-excluded={key !== 'keep'}>
        {key === 'keep' ? <Pin size={12}/> : <Ban size={12}/>}
        {label}
        {change && direct && <button type="button" aria-label={'移除' + label} onClick={() => {
          const next = { ...source, [key]:source[key].filter(i => i !== id) };
          change(hasSelection(next) ? next : undefined);
        }}><X size={13}/></button>}
        {change && !direct && <small>来自文字</small>}
      </span>;
    }))}
  </div>;
}

export function SelectionEditor({ items, selection, change, load, disabled, conditions }: Props) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Selection>(emptySelection);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const filtered = items.filter(g => (!category || category === g.category) &&
    (g.name + g.color + categoryNames[g.category]).toLowerCase().includes(query.trim().toLowerCase()));
  const toggleCategory = (slot:Category) => setPending(prev => ({
    ...prev, avoidCategories:prev.avoidCategories.includes(slot) ?
      prev.avoidCategories.filter(c => c !== slot) : [...prev.avoidCategories,slot]
  }));
  function toggle(g:Garment, key:'keep'|'avoid') {
    setPending(prev => {
      if (prev[key].includes(g.id)) return { ...prev,[key]:prev[key].filter(id => id !== g.id) };
      if (key === 'keep') return withFixed(prev,g,items);
      return { ...prev,avoid:[...prev.avoid,g.id] };
    });
  }
  return <div className="ww-selector">
    <button className="ww-secondary" type="button" disabled={disabled} onClick={() => {
      setPending(selection ?? emptySelection()); setQuery(''); setCategory(''); setOpen(true);
    }}><SlidersHorizontal size={16}/>固定或排除单品</button>
    <SelectionSummary items={items} conditions={{ ...conditions, selection }} change={disabled ? undefined : change}/>
    {open && <Sheet title="固定或排除单品" close={() => setOpen(false)}>
      <div className="ww-pick">
        <p>每类可固定一件。挑同类的另一件会替换原固定项。</p>
        <div className="ww-pick-query">
          <input type="search" aria-label="搜索可用单品" placeholder="按名称或颜色搜索" value={query} onChange={e => setQuery(e.target.value)}/>
          <select aria-label="筛选单品类别" value={category} onChange={e => setCategory(e.target.value as Category | '')}>
            <option value="">全部类别</option>
            {categories.map(c => <option key={c} value={c}>{categoryNames[c]}</option>)}
          </select>
        </div>
        <div className="ww-exclude-row"><span>今天不穿</span>{categories.map(c =>
          <button key={c} type="button" aria-pressed={pending.avoidCategories.includes(c)}
            onClick={() => toggleCategory(c)}>{categoryNames[c]}</button>)}</div>
        <SelectionSummary items={items} conditions={{selection:pending}} change={next => setPending(next ?? emptySelection())}/>
        <div className="ww-options">
          {!filtered.length && <p>没有匹配的可用单品。请检查筛选或衣橱里的暂停状态。</p>}
          {filtered.map(g => <div key={g.id}>
            <OutfitImage item={g} load={load}/>
            <div><strong>{g.name}</strong><small>{categoryNames[g.category]} · {g.color}</small></div>
            <button type="button" aria-label={'固定' + g.name} aria-pressed={pending.keep.includes(g.id)}
              disabled={pending.avoid.includes(g.id) || pending.avoidCategories.includes(g.category)}
              onClick={() => toggle(g,'keep')}>{pending.keep.includes(g.id) && <Check size={13}/>}固定</button>
            <button type="button" aria-label={'排除' + g.name} aria-pressed={pending.avoid.includes(g.id)}
              disabled={pending.keep.includes(g.id) || pending.avoidCategories.includes(g.category)}
              onClick={() => toggle(g,'avoid')}>排除</button>
          </div>)}
        </div>
      </div>
      <footer>
        <button type="button" className="ww-link" onClick={() => setPending(emptySelection())}>清空选择</button>
        <button type="button" className="ww-primary" onClick={() => {
          change(hasSelection(pending) ? pending : undefined); setOpen(false);
        }}>完成选择</button>
      </footer>
    </Sheet>}
  </div>;
}

/** 模型只看可用衣物。缺件时在设备上核对暂停原因，避免将暂停或删除的衣物发给模型。 */
export function MissingSupport({ wardrobe, conditions, edit }: {
  wardrobe:WardrobeService; conditions:AIRecommendationConditions; edit?:()=>void;
}) {
  const [all,setAll] = useState<Garment[]>([]);
  useEffect(() => {
    let active = true;
    void wardrobe.list().then(list => { if (active) setAll(list); }).catch(() => undefined);
    return () => { active = false; };
  },[wardrobe]);
  const available = all.filter(g => availability(g) === 'available');
  let selection = conditions.selection ?? emptySelection();
  try { selection = resolveSelection(available,conditions); } catch { /* 主提示已说明选择冲突 */ }
  const excluded = (g:Garment) => selection.avoid.includes(g.id) || selection.avoidCategories.includes(g.category);
  const needed = (category:Category) => selection.keep.some(id => available.find(g=>g.id===id)?.category === category);
  const allowed = new Set(available.filter(g => !excluded(g)).map(g => g.category));
  const missing:Category[] = [];
  if (!allowed.has('shoes')) missing.push('shoes');
  if (needed('dress') || (!needed('top') && !needed('bottom') && !allowed.has('dress'))) {
    if (!allowed.has('top') || !allowed.has('bottom')) missing.push('dress');
  }
  if (!allowed.has('dress') || needed('top') || needed('bottom')) {
    if (!allowed.has('top')) missing.push('top');
    if (!allowed.has('bottom')) missing.push('bottom');
  }
  const blocked = all.filter(g => missing.includes(g.category));
  const paused = blocked.filter(g => availability(g) === 'paused');
  const denied = blocked.filter(g => availability(g) === 'available' && excluded(g));
  const names = (list:Garment[]) => list.slice(0,2).map(g => g.name).join('、') + (list.length>2 ? '等 ' + list.length + ' 件' : '');
  return <div className="ww-missing">
    {(paused.length > 0 || denied.length > 0) && <p>
      {paused.length > 0 && names(paused) + '正在暂停。'}{denied.length > 0 && names(denied) + '本次已排除。'}
    </p>}
    <div className="ww-actions">
      <Link className="ww-link" href="/wardrobe">{paused.length ? '去衣橱恢复或添加' : '去衣橱添加'}</Link>
      {edit ? <button type="button" className="ww-link" onClick={edit}>修改要求</button> :
        <a className="ww-link" href="#compose">修改要求</a>}
    </div>
  </div>;
}
