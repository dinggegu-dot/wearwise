'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, History, CalendarCheck, Undo2 } from 'lucide-react';
import type { createServices } from '@/composition';
import { WearDigest, RecordButton, RecordOutfit } from './rotation-ui';
import { useMode } from '@/composition/mode-provider';
import { beijingDate, beijingMidnight } from '@/shared/domain/beijing-date';
import { Sheet } from '@/shared/ui/sheet';
import { OutfitFlatLay, OutfitImage } from '@/modules/recommendation/ui';
import { categoryNames } from '@/modules/recommendation/choices';
import type { OutfitResult } from '@/modules/session';
import type { Garment } from '@/modules/wardrobe';
import { displayedItems, wearLabels, type WearDay } from './index';

type Services = ReturnType<typeof createServices>;
type Props = { services: Services; items:Garment[] };
const describeError = (e: unknown) => e instanceof Error ? e.message : '穿着记录未保存，请重试。';

function useWearDays(services: Services, archive = false, includeYesterday = false) {
  const { mode } = useMode();
  const [days, setDays] = useState<WearDay[]>([]);
  const [date, setDate] = useState(beijingDate);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const channel = useRef<BroadcastChannel | undefined>(undefined);
  const locked = useRef(false);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++seq.current;
    const today = beijingDate();
    try {
      const data: (WearDay | undefined)[] = archive ? await services.wearLog.recent(3650) : await Promise.all([
        services.wearLog.get(today),
        ...(includeYesterday ? [services.wearLog.get(beijingDate(beijingMidnight(today).getTime() - 1))] : [])
      ]);
      if (ticket !== seq.current) return;
      setDate(today); setDays(data.filter((d): d is WearDay => !!d)); setReady(true);
    } catch (e) {
      if (ticket === seq.current) setError(describeError(e));
    }
  }, [services, archive, includeYesterday]);
  useEffect(() => {
    void refresh();
    const handle = () => void refresh();
    const bus = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('wearwise-wear-' + mode);
    if (bus) bus.onmessage = handle;
    channel.current = bus;
    const tick = window.setInterval(() => { if (date !== beijingDate()) handle(); },15000);
    window.addEventListener('focus', handle);
    window.addEventListener('wearwise-day', handle);
    return () => { seq.current++; bus?.close(); channel.current = undefined; window.clearInterval(tick); window.removeEventListener('focus', handle); window.removeEventListener('wearwise-day',handle); };
  },[refresh,mode,date]);
  async function save(task:()=>Promise<unknown>) {
    if (locked.current) return false;
    setSaving(true); locked.current = true; setError('');
    try {
      await task(); channel.current?.postMessage('updated'); await refresh(); return true;
    } catch (e) {
      setError(describeError(e)); await refresh(); return false;
    } finally { locked.current = false; setSaving(false); }
  }
  return { days, ready, date, saving, save, error };
}
type LogState = ReturnType<typeof useWearDays>;

function DayRow({ services, day, items, state }: Props & { day: WearDay; state:LogState }) {
  const load = useCallback((id:string) => services.wardrobe.image(id), [services]);
  const [correct,setCorrect] = useState(false);
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(day.choice.snapshots[0].id);
  const [to, setTo] = useState('');
  const original = day.choice.snapshots.find(g => g.id === from);
  const candidates = items.filter(g => g.category === original?.category && g.id !== from);
  const { save, saving } = state;
  const actual = displayedItems(day);
  return <article className="ww-day">
    <div className="ww-day-line">
      <div className="ww-thumbs">{actual.map(item => <OutfitImage key={item.id} item={item} load={load}/>)}</div>
      <div>
        <strong>{day.date === state.date ? '今天' : day.date} · {wearLabels[day.status]}</strong>
        <p>{actual.map(g => g.name).join(' / ')}</p>
        {day.change && <small>原选{day.choice.snapshots.find(s => s.id === day.change!.fromId)?.name}</small>}
      </div>
    </div>
    {correct && <RecordOutfit services={services} items={items} day={day} onClose={()=>setCorrect(false)}/>}
    <div className="ww-day-buttons">
      <button type="button" disabled={saving} onClick={()=>setCorrect(true)}>修改实穿</button>
      <button type="button" aria-pressed={day.status === 'worn'} disabled={saving}
        onClick={() => void save(() => services.wearLog.mark(day,day.status === 'worn' ? 'planned' : 'worn'))}>按这套穿了</button>
      <button type="button" aria-expanded={editing} aria-pressed={day.status === 'changed'} disabled={saving}
        onClick={() => setEditing(!editing)}>换了一件</button>
      <button type="button" aria-pressed={day.status === 'skipped'} disabled={saving}
        onClick={() => void save(() => services.wearLog.mark(day,day.status === 'skipped' ? 'planned' : 'skipped'))}>没穿这套</button>
      <button type="button" className="ww-link" disabled={saving} onClick={() => {
        if (day.status === 'planned' || window.confirm('这一天已有穿着记录，确定撤销选定和记录吗？'))
          void save(() => services.wearLog.undo(day));
      }}><Undo2 size={14}/>撤销选定</button>
    </div>
    {editing && <div className="ww-change">
      <label>原单品<select value={from} onChange={e => { setFrom(e.target.value); setTo(''); }}>
        {day.choice.snapshots.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      <label>实际穿了<select value={to} onChange={e => setTo(e.target.value)}>
        <option value="">{candidates.length ? '选择另一件' : '没有其他可用' + (original ? categoryNames[original.category] : '单品')}</option>
        {candidates.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
      <button type="button" className="ww-secondary" disabled={!to || saving} onClick={async () => {
        if (await save(() => services.wearLog.mark(day,'changed',{fromId:from,toId:to}))) setEditing(false);
      }}>保存更换</button>
      {day.change && <button type="button" className="ww-link" onClick={() => void save(() => services.wearLog.mark(day,'planned'))}>恢复原选择</button>}
    </div>}
  </article>;
}

export function WearJournal(props:Props) {
  const { mode } = useMode();
  const [showSamples,setShowSamples] = useState(false);
  const state = useWearDays(props.services,true);
  const sample = (day:WearDay)=>mode==='demo' && day.id.startsWith('sample-') && day.revision===1;
  const samples = state.days.filter(sample);
  const history = state.days.filter(day=>!sample(day));
  const [limit, setLimit] = useState(7);
  return <section className="ww-journal" id="wear-journal" aria-label="穿着记录">
    <div className="ww-section-label"><CalendarCheck size={19}/><h2>穿着记录</h2><RecordButton services={props.services} items={props.items}/></div>
    <WearDigest full services={props.services}/>
    <p>按北京时间记录。选定和实际穿过分开保存，不会自动改变长期偏好。</p>
    {state.error && <p role="alert">{state.error}</p>}
    {!state.ready && !state.error && <p role="status">正在读取…</p>}
    {state.ready && !state.days.length && <p>在首页或穿搭推荐点「就穿这套」，当天的选择会留在这里。</p>}
    {history.slice(0,limit).map(day => <DayRow key={day.id+day.revision} day={day} {...props} state={state}/>)}
    {!!samples.length && <div className="sample-history">
      <button type="button" className="ww-link" aria-expanded={showSamples} onClick={()=>setShowSamples(!showSamples)}>{showSamples?'收起':'展开'} {samples.length} 天示例记录</button>
      {showSamples && samples.map(day=><DayRow key={day.id} day={day} {...props} state={state}/>)}
    </div>}
    {history.length > limit && <button className="ww-secondary" onClick={() => setLimit(limit + 14)}>查看更早记录</button>}
  </section>;
}

export function DecisionActions({ services, items, current, results, disabled, children, home = false }: Props & {
  current?: OutfitResult; results:OutfitResult[]; disabled?:boolean; children?:React.ReactNode; home?:boolean;
}) {
  const { mode } = useMode();
  const state = useWearDays(services,false,home);
  const today = state.days.find(d => d.date === state.date);
  const yesterday = home && state.days.find(d => d.date !== state.date && d.status === 'planned');
  const dismissalKey = 'wearwise-' + mode + '-ignored-day';
  const [skippedDay, setSkippedDay] = useState(() => {
    try { return window.sessionStorage.getItem(dismissalKey); } catch { return null; }
  });
  const [review, setReview] = useState(false);
  const [previewId, setPreviewId] = useState('');
  const [detail, setDetail] = useState(home && !current);
  const load = useCallback((id:string) => services.wardrobe.image(id), [services]);
  const index = results.findIndex(r => r.id === previewId);
  const previous = results[index];
  const choose = async (item:OutfitResult) => {
    if (today && today.choice.resultId !== item.id && !window.confirm('今天已有选择，确定用这套替换吗？原来的穿着状态也会重置。')) return;
    if (await state.save(() => services.wearLog.choose(item.id,today,state.date))) {
      setDetail(true); setPreviewId('');
    }
  };
  const chooseButton = (item:OutfitResult) => {
    const same = item.id === today?.choice.resultId;
    const selected = same && today?.status !== 'skipped';
    return <button type="button" className="ww-primary" disabled={!state.ready || disabled || state.saving}
      onClick={() => { if (selected) { setPreviewId(''); setDetail(true); } else void choose(item); }}>
      <Check size={17}/>{state.saving ? '保存中…' : selected ? today.status === 'changed' ? '查看实穿' : '今天已选定' : same ? '重新选定' : today ? '改选这套' : '就穿这套'}
    </button>;
  };
  return <div className="ww-decision">
    <div className="ww-actions">
      {current && chooseButton(current)}
      {children}
      {results.length > 1 && <button type="button" className="ww-link" disabled={disabled}
        onClick={() => setPreviewId(results.at(-2)!.id)}><History size={16}/>回看 {results.length} 套</button>}
    </div>
    {state.error && !previous && <p role="alert">{state.error}</p>}
    {today && <div className="ww-today-saved" aria-live="polite">
      <button className="ww-summary" type="button" aria-expanded={detail} onClick={() => setDetail(!detail)}>
        <span><CalendarCheck size={16}/>今天 · {wearLabels[today.status]}</span>
        <span>{detail ? '收起' : today.choice.resultId === current?.id ? '记录实际穿着' : '查看今天的选择'}</span>
      </button>
      {!detail && home && today.choice.resultId !== current?.id && today.status !== 'skipped' &&
        <p className="ww-saved-names">{displayedItems(today).map(item=>item.name).join(' / ')}</p>}
      {detail && <DayRow key={today.id+today.revision} services={services} items={items} state={state} day={today}/>}
    </div>}
    {yesterday && yesterday.date !== skippedDay && <div className="ww-yesterday">
      <div className="ww-actions">
        <button type="button" className="ww-link" aria-expanded={review} onClick={() => setReview(!review)}>
          <CalendarCheck size={16}/>{review ? '收起昨天的选择' : '昨天穿了这套吗？'}
        </button>
        <button type="button" className="ww-link" onClick={() => {
          setSkippedDay(yesterday.date);
          try { window.sessionStorage.setItem(dismissalKey,yesterday.date); } catch { /* 此次访问仍可跳过 */ }
        }}>先跳过</button>
      </div>
      {review ? <DayRow key={yesterday.id} services={services} items={items} state={state} day={yesterday}/> :
        <p className="ww-saved-names">{yesterday.choice.snapshots.map(item=>item.name).join(' / ')}</p>}
    </div>}
    {previous && <Sheet title={'本轮回看 · ' + (index + 1) + ' / ' + results.length} close={() => setPreviewId('')}>
      <div className="ww-past">
        <OutfitFlatLay result={previous} load={load}/>
        <p>{previous.snapshots.map(s => s.name).join(' / ')}</p>
        <p>{previous.reason}</p>
        {state.error && <p role="alert">{state.error}</p>}
      </div>
      <footer>
        <button type="button" className="ww-secondary" aria-label="上一套" disabled={index === 0} onClick={() => setPreviewId(results[index-1].id)}><ArrowLeft size={17}/></button>
        <button type="button" className="ww-secondary" aria-label="下一套" disabled={index === results.length-1} onClick={() => setPreviewId(results[index+1].id)}><ArrowRight size={17}/></button>
        {chooseButton(previous)}
      </footer>
    </Sheet>}
  </div>;
}
