'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CalendarPlus, Check, ChevronDown } from 'lucide-react';
import type { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import { isCandidate, type Category, type Garment } from '@/modules/wardrobe';
import { completeOutfit, categoryNames } from '@/modules/recommendation/choices';
import { OutfitImage } from '@/modules/recommendation/ui/outfit-image';
import { Sheet } from '@/shared/ui/sheet';
import { beijingDate, isDateOnly } from '@/shared/domain/beijing-date';
import { displayedItems, type WearDay } from './index';
import { isIdle, rotationOptions, shiftDate, wearLabel, type RotationMode } from './analysis';

export type Services = ReturnType<typeof createServices>;
type Overview = Awaited<ReturnType<Services['wearLog']['overview']>>;
type Props = { services:Services };
export function useWearOverview(services:Services | undefined) {
  const [data,setData] = useState<Overview>();
  const [error,setError] = useState('');
  const [revision,retry] = useState(0);
  useEffect(() => {
    if (!services) return;
    let active = true;
    const today = beijingDate();
    const handle = () => { if (today !== beijingDate()) retry(n=>n+1); };
    const subscription = services.wearLog.watch().subscribe({
      next:result=>{ if (active) { setData(result); setError(''); } },
      error:()=>{ if (active) { setData(undefined); setError('实穿统计暂时不可用'); } }
    });
    const timer = window.setInterval(handle,30000);
    window.addEventListener('focus',handle);
    return () => { active=false; subscription.unsubscribe(); clearInterval(timer); window.removeEventListener('focus',handle); };
  },[services,revision]);
  return { data,error,retry:()=>retry(n=>n+1) };
}

const explanations:Record<RotationMode,string> = {
  balanced:'参考常穿组合，刚穿过的单品少选几次。',
  familiar:'优先选常穿的单品和经常一起穿的组合。',
  rediscover:'优先挑一件久未穿的衣服，搭配熟悉的单品。',
  off:'保留日记，新搭配不再参考实穿次数。'
};
export function RotationControl({services, disabled, memory = true, onApply, compact=false}:Props & {
  disabled?:boolean; memory?:boolean; onApply?:()=>void; compact?:boolean;
}) {
  const {data,error,retry} = useWearOverview(services);
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState('');
  const [failed,setFailed] = useState('');
  const label = useId();
  async function select(mode:RotationMode) {
    setSaving(true);setFailed('');setMessage('');
    try {
      await services.wearLog.setRotation(mode);
      setMessage('已保存，下次生成时生效。');
    } catch { setFailed('未能保存轮换方式，请重试。'); }
    finally { setSaving(false); }
  }
  if (error) return <p role="alert">{error} <button className="ww-link" onClick={retry}>重试统计</button></p>;
  if (!data) return <div className="rotation-wait" aria-busy="true"/>;
  const idle = data.idle.filter(s=>isCandidate(data.garments.find(g=>g.id===s.id)));
  return <div className={'rotation'+(compact?' rotation-compact':'')}>
    <div className="rotation-picker">
      <label htmlFor={label}>轮换方式</label>
      <span className="select-line"><select id={label} value={data.mode} disabled={!memory || disabled || saving}
        onChange={event=>void select(event.target.value as RotationMode)}>
        {Object.entries(rotationOptions).map(([value,name])=><option key={value} value={value}>{name}</option>)}
      </select><ChevronDown size={14} aria-hidden/></span>
      {onApply && <button className="ww-link" type="button" disabled={!memory || disabled || saving} onClick={onApply}>按此重搭<ArrowRight size={14}/></button>}
    </div>
    <small>{!memory ? '推荐记忆已关闭，本次不使用穿着记录。' :
      data.mode==='rediscover' && !idle.length ? '没有符合条件的闲置单品，先按其他要求搭配。' :
      data.mode!=='off' && !data.days && !idle.length ? '记下真正穿过的搭配，下次推荐就有了依据。' :
      explanations[data.mode]}</small>
    <span className="rotation-status" role="status">{message}</span>
    {failed && <p role="alert">{failed}</p>}
  </div>;
}

export function WearDigest({services, full=false}:Props & {full?:boolean}) {
  const {mode} = useMode();
  const {data,error,retry} = useWearOverview(services);
  const load = useCallback((id:string)=>services.wardrobe.image(id),[services]);
  if (error) return <p role="alert">{error} <button className="ww-link" onClick={retry}>重试统计</button></p>;
  if (!data) return null;
  const {byId,garments,days,quarantined,frequent} = data;
  const idle = data.idle.filter(s=>isCandidate(garments.find(g=>g.id===s.id)));
  const top = frequent[0] && garments.find(g=>g.id===frequent[0].id);
  const idleItem = idle[0] && garments.find(g=>g.id===idle[0].id);
  return <section className={'wear-digest'+(full?' wear-full':'')} aria-label="近 30 天实穿统计">
    <div className="digest-summary">
      <div><span className="ww-kicker">{mode==='demo'?'示例记录 · ':''}近 30 天</span>
      <h2>{days ? (frequent.length ? '穿了 ' + frequent.length + ' 件，' : '') + '记了 ' + days + ' 天' : '记下今天穿了什么'}</h2>
      <p>只算确认穿过的搭配。{idle.length ? '有 '+idle.length+' 件可用单品至少 30 天没有实穿记录。' : '暂停中的衣物不计入可搭的闲置单品。'}</p></div>
      {full ? <RotationControl services={services}/> : <Link className="ww-link" href="/preferences#wear-journal">查看与补记 <ArrowRight size={15}/></Link>}
    </div>
    {(top || idleItem) && <div className="wear-highlights">
      {[top,idleItem].map((g,i)=>g && <Link key={g.id} href={i ? '/wardrobe?order=idle' : '/wardrobe?order=popular'}>
        <OutfitImage item={g} load={load}/>
        <div><small>{i?'再穿一次':'最近常穿'}</small><strong>{g.name}</strong><span>{wearLabel(byId.get(g.id)!)}</span></div>
        <ArrowRight size={16} aria-hidden/>
      </Link>)}
    </div>}
    {quarantined>0 && <p role="alert">升级时有 {quarantined} 条异常记录单独保留在本机，未计入统计或备份。请保留此浏览器的数据。</p>}
  </section>;
}

// 只在用户改变日期时取一份版本快照。用户编辑过程中不能悄悄接受另一页写入的新版本。
export function RecordOutfit({services,items,onClose,day}:Props & {
  items:Garment[]; onClose:()=>void; day?:WearDay
}) {
  const {mode,setLocked} = useMode();
  const [date,setDate] = useState(day?.date ?? beijingDate());
  const [expected,setExpected] = useState<WearDay>();
  const [ready,setReady] = useState(false);
  const [selected,setSelected] = useState<Partial<Record<Category,string>>>({});
  const [saving,setSaving] = useState(false);
  const [error,setError] = useState('');
  const [retry,setRetry] = useState(0);
  const today = beijingDate();
  const load = useCallback((id:string)=>services.wardrobe.image(id),[services]);
  const available = items.filter(g=>isCandidate(g));
  const selection = available.filter(g=>selected[g.category]===g.id);
  useEffect(()=>{
    let active = true;
    setReady(false);setError('');setExpected(undefined);setSelected({});
    if (!isDateOnly(date) || date>beijingDate() || date<'1900-01-01') return;
    void services.wearLog.get(date).then(previous=>{
      if (!active) return;
      setExpected(previous); setReady(true);
      if (previous) setSelected(Object.fromEntries(displayedItems(previous).map(g=>[g.category,g.id])));
    }).catch(()=>{ if (active) setError('未能读取这天的记录，请重试。'); });
    return ()=>{active=false;};
  },[date,services,retry]);
  function change(category:Category,id:string) {
    const next = {...selected,[category]:id};
    if (id && category==='dress') { delete next.top; delete next.bottom; }
    if (id && (category==='top' || category==='bottom')) delete next.dress;
    setSelected(next);
  }
  async function save() {
    if (!ready || saving || !completeOutfit(selection)) return;
    if (expected && !window.confirm(date+' 已有搭配。确认用这套替换当天记录，并标为穿过吗？')) return;
    setSaving(true);setError('');setLocked(true);
    try {
      await services.wearLog.record(date,selection,expected);
      notifyDay(mode);
      onClose();
    } catch (cause) { setError(cause instanceof Error?cause.message:'记录未保存，请重试。'); }
    finally { setLocked(false); setSaving(false); }
  }
  const validDate = isDateOnly(date) && date<=today && date>='1900-01-01';
  return <Sheet title={day?'修改实穿':'补记穿搭'} close={()=>{if(!saving) onClose();}}>
    <div className="wear-entry">
      <label>穿着日期<input type="date" min="1900-01-01" max={today} disabled={saving} value={date} onChange={e=>{if(date!==e.target.value) {setReady(false);setDate(e.target.value);}}}/></label>
      <div className="entry-shortcuts">{['今天','昨天','前天'].map((text,n)=>
        <button type="button" key={text} aria-pressed={date===shiftDate(today,-n)} disabled={saving} onClick={()=>setDate(shiftDate(today,-n))}>{text}</button>)}</div>
      {!validDate ? <p role="alert">请选择今天或之前的有效日期。</p> : !ready && !error ? <p role="status">正在读取当天记录…</p> :
        expected ? <p>已有{expected.status==='planned'?'计划':'记录'} · {displayedItems(expected).map(g=>g.name).join('、')}。暂停或已删除的衣物须另选。</p> :
        <p>{available.some(g=>g.category==='dress')?'选上衣和下装，或一件连衣裙，再配一双鞋。':'选上衣、下装和鞋履。'}外套可选。</p>}
      <div className="entry-fields">
      {(['top','bottom','dress','shoes','outerwear'] as Category[]).map(slot=>{
        const options = available.filter(g=>g.category===slot);
        if (!options.length && (slot==='dress' || slot==='outerwear')) return null;
        const current = selection.find(g=>g.category===slot);
        return <label key={slot}>{categoryNames[slot]}
          <select disabled={!ready||saving||!options.length} value={current?.id??''} onChange={e=>change(slot,e.target.value)}>
            <option value="">{options.length ? '未选' : '衣橱里暂无' + categoryNames[slot]}</option>
            {options.map(g=><option key={g.id} value={g.id}>{g.name} · {g.color}</option>)}
          </select></label>;
      })}
      </div>
      {!!selection.length && <div className="ww-thumbs">{selection.map(g=><OutfitImage key={g.id} item={g} load={load}/>)}</div>}
      {error && <div role="alert">{error} <button type="button" className="ww-link" onClick={()=>setRetry(n=>n+1)}>重新读取</button></div>}
      <div className="ww-actions"><button type="button" className="ww-primary" disabled={saving||!ready||!completeOutfit(selection)} onClick={()=>void save()}><Check size={15}/>{saving?'保存中…':'保存实穿'}</button>
        <Link className="ww-link" href="/wardrobe">去衣橱补充</Link></div>
    </div>
  </Sheet>;
}
export function notifyDay(mode:string) {
  if (typeof BroadcastChannel !== 'undefined') {
    const bus=new BroadcastChannel('wearwise-wear-'+mode);
    bus.postMessage('updated');bus.close();
  }
  window.dispatchEvent(new Event('wearwise-day'));
}
export function RecordButton({services,items}:Props & {items:Garment[]}) {
  const [adding,setAdding] = useState(false);
  return <><button className="ww-secondary" type="button" onClick={()=>setAdding(true)}><CalendarPlus size={16}/>补记穿搭</button>
    {adding&&<RecordOutfit services={services} items={items} onClose={()=>setAdding(false)}/>}</>;
}
