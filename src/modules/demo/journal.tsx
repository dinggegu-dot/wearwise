'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronRight } from 'lucide-react';
import { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import { Sheet } from '@/shared/ui/sheet';
import { beijingDate } from '@/shared/domain/beijing-date';
import { isCandidate, type Garment } from '@/modules/wardrobe';
import { categoryNames, completeOutfit, hasSelection } from '@/modules/recommendation/choices';
import { OutfitImage } from '@/modules/recommendation/ui/outfit-image';
import { notifyDay, useWearOverview, type Services } from '@/modules/wear-log/rotation-ui';
import { displayedItems, outfitsFromHistory, wearLabels, type WearDay } from '@/modules/wear-log';
import { HistoryPicker, type HistoryPick } from './history-picker';
import { wearLabel, isIdle, type WearStat } from '@/modules/wear-log/analysis';
import { demoAssetUrl } from './index';
import { seasons, looks, magazine, matchPiece, piecesFor, seasonTitles, type Look, type Season } from './seasons';
import { useLocalStudy, studyUrl } from './local-study';

const campaign: Record<string,string> = {
  'spring-1':'17_look_casual','autumn-1':'16_look_business','winter-1':'18_look_date'
};

export function JournalCover({compact=false}:{compact?:boolean}) {
  const study = useLocalStudy();
  const cover = (id:string) => study ? studyUrl(id) : demoAssetUrl('refs/'+campaign[id]+'.jpg');
  return <Link href="/journal" className={'journal-cover'+(compact?' is-compact':'')} aria-label="翻阅四季衣志，查看八套男装">
    <img className="cover-left" src={cover('spring-1')} alt="" data-study={study} fetchPriority="high"/>
    <div className="cover-title">
      <span className="small-caps">The Seasonal Edit</span>
      <strong>四季衣志</strong>
      <span className="cover-deck">十二件男装，八套四季搭配</span>
      <span className="cover-link">翻阅本期 <ArrowRight size={16} strokeWidth={1.4}/></span>
    </div>
    <img className="cover-right" src={cover('autumn-1')} alt="" data-study={study}/>
  </Link>;
}

function TryLook({services,look,items,stats,recent,today,close}:{
  services:Services; look:Look; items:Garment[]; stats:Map<string,WearStat>; recent:WearDay[]; today:string; close:()=>void;
}) {
  const {mode,setLocked} = useMode();
  const router = useRouter();
  const specs = piecesFor(look);
  const load = useCallback((id:string)=>services.wardrobe.image(id),[services]);
  const [ids,setIds] = useState(()=>specs.map(spec=>matchPiece(spec,items)?.g.id ?? ''));
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [recorded,setRecorded] = useState(false);
  const chosen = specs.map((spec,i)=>items.find(g=>g.id===ids[i] && g.category===spec.category));
  const garments = chosen.filter((g):g is Garment=>!!g);
  const complete = garments.length===specs.length && completeOutfit(garments);
  const [anchor,setAnchor] = useState('');
  const single = garments.find(g=>g.id===anchor);
  const [pick,setPick] = useState<HistoryPick>();
  const selectArea = useRef<HTMLDivElement>(null);
  const slots = specs.map(spec=>spec.category);
  const outfits = outfitsFromHistory(recent,today,items,slots);
  const stale = !!pick && !outfits.some(day=>day.key===pick.key);
  const missingAnchor = !!anchor && !single;
  const save = async (action:'worn'|'recommend') => {
    if (busy || stale || missingAnchor || (!complete && !(action==='recommend' && single))) return;
    setBusy(true); setLocked(true); setError('');
    try {
      if (action==='worn') {
        const date = beijingDate();
        const previous = await services.wearLog.get(date);
        if (previous && !window.confirm('今天已有'+wearLabels[previous.status]+'「'+
          displayedItems(previous).map(g=>g.name).join('、')+'」。用本次搭配替换吗？')) return;
        await services.wearLog.commitFitting(garments,pick,()=>
          services.wearLog.record(date,garments,previous));
        notifyDay(mode); setRecorded(true);
        return;
      }

      // 只保存搭配草稿。让用户在推荐页决定是否生成、是否启用云端。
      const draft = await services.session.getSettingsDraft();
      if (hasSelection(draft.selection) && !window.confirm('将替换推荐页现有的固定和排除条件，保留场景与喜好。继续吗？')) return;
      const fixed = single ? [single] : garments;
      await services.wearLog.commitFitting(pick?garments:fixed,pick,()=>services.session.saveSettingsDraft({
        ...draft,
        selection:{
          keep:fixed.map(g=>g.id), avoid:[],
          avoidCategories:single || fixed.some(g=>g.category==='outerwear') ? [] : ['outerwear']
        }
      },draft));
      router.push('/recommendations');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '未能保存，请重试。');
    } finally { setBusy(false); setLocked(false); }
  };
  return <Sheet title={look.title} close={()=>{ if (!busy) close(); }}>
    <div className="fitting">
      {recorded ? <div className="fit-success" role="status">
        <Check size={24}/><h3>已记入今天的{mode==='demo'?'示例':''}实穿</h3>
        <p>本次更新了 {garments.length} 件衣物的穿着统计。</p>
        <div className="ww-actions"><Link className="ww-primary" href="/preferences#wear-journal">查看穿着记录</Link>
          <button className="ww-link" onClick={close}>继续选搭</button></div>
      </div> : <>
        <p>从{mode==='demo'?'示例衣橱':'我的衣橱'}找到了 {garments.length} / {specs.length} 件。可替换单品，也可只固定一件，让推荐补齐。</p>
        <HistoryPicker outfits={outfits} disabled={busy} pick={pick} choose={row=>{
          setPick({key:row.key,date:row.date,prior:pick?.prior??ids,priorAnchor:pick?.priorAnchor??anchor});
          setIds(row.garments.map(g=>g.id)); setAnchor(''); setError('');
        }} undo={()=>{
          if (!pick) return;
          setIds(pick.prior); setAnchor(pick.priorAnchor); setPick(undefined); setError('');
          if (!outfits.length) {
            const area=selectArea.current;
            (area?.querySelector<HTMLSelectElement>('select:enabled') ?? area)?.focus();
          }
        }}/>
        {stale && <p role="alert">原记录或衣物有变化。请撤回带入，或重新选一套。</p>}
        {missingAnchor && <p role="alert">原先固定的衣物已不可用，请重新选择。</p>}
        <div className="fit-select" ref={selectArea} tabIndex={-1} role="group" aria-label="选择搭配单品">
          {specs.map((spec,i)=>{
            const selected = chosen[i];
            const stat = selected && stats.get(selected.id);
            const options = items.filter(g=>g.category===spec.category);
            return <div className="fit-slot" key={spec.slug}>
              {selected ? <OutfitImage item={selected} load={load}/> : <img src={demoAssetUrl(spec.assetPath)} alt="" className="fit-missing"/>}
              <label>
                <small>{categoryNames[spec.category]} · {spec.name}</small>
                <select disabled={busy||!options.length} aria-label={'选择'+categoryNames[spec.category]} value={selected?.id??''}
                  onChange={event=>{
                    const value=event.currentTarget.value;
                    setIds(old=>old.map((id,j)=>i===j?value:id)); setAnchor(''); setPick(undefined); setError('');
                  }}>
                  <option value="">{options.length?'请选一件替代':'暂无可用单品'}</option>
                  {options.map(g=><option key={g.id} value={g.id}>{g.name} · {g.color}</option>)}
                </select>
                {stat && <small data-idle={isIdle(stat)}>{selected?.name!==spec.name?'同类替代 · ':''}{wearLabel(stat)}</small>}
              </label>
              {selected && <button type="button" disabled={busy} aria-pressed={single?.id===selected.id}
                aria-label={'只固定'+selected.name} onClick={()=>setAnchor(single?.id===selected.id?'':selected.id)}>
                {single?.id===selected.id?'已固定':'只固定这件'}</button>}
            </div>;
          })}
        </div>
        {!complete && <p>缺少的款式不会自动入库。<Link href="/wardrobe">去衣橱添加衣物</Link></p>}
        {error && <p role="alert">{error}</p>}
        <div className="ww-actions">
          <button className="ww-primary" disabled={busy||stale||missingAnchor||(!complete&&!single)} onClick={()=>void save('recommend')}>
            {single?'围绕这件搭配':'固定整套去推荐'} <ArrowRight size={16}/></button>
          <button className="ww-secondary" disabled={busy||stale||missingAnchor||!complete||!!single} onClick={()=>void save('worn')}>今天穿了这套</button>
        </div>
        <small>固定只会修改推荐条件。确认实穿后，才会计入穿着次数。</small>
      </>}
    </div>
  </Sheet>;
}

function LookSpread({look,study,open,ready}:{look:Look;study:boolean;open:()=>void;ready:boolean}) {
  const [missing,setMissing] = useState(false);
  const photo = study&&!missing ? studyUrl(look.id) : campaign[look.id] && demoAssetUrl('refs/'+campaign[look.id]+'.jpg');
  const pieces = piecesFor(look);
  return <article className="journal-spread" data-look={look.id} aria-label={look.title}>
    <div className="journal-visual" data-portrait={!!photo} data-study={study&&!missing}>
      {photo && <figure className="editorial-photo">
        <img src={photo} alt={(study&&!missing?'原刊男装造型':'WearWise 搭配示例')+' · '+look.title}
          onError={()=>setMissing(true)}/>
        <figcaption>{study&&!missing?'原刊对照':'示例穿搭'}</figcaption>
      </figure>}
      <div className="journal-board" data-count={pieces.length}>
        {pieces.map(g=><img key={g.slug} src={demoAssetUrl(g.assetPath)} alt={g.name} data-cat={g.category}/>)}
      </div>
    </div>
    <div className="journal-copy">
      <div className="journal-byline"><span>Look {look.no}</span><i></i>{look.english}</div>
      <h2>{look.title}</h2>
      <p className="look-tip">{look.tip}</p>
      <p className="look-items">{pieces.map(g=>g.name).join(' · ')}</p>
      <button type="button" className="ww-primary" onClick={open} disabled={!ready}
        aria-label={'用我的衣橱搭配'+look.title}>用我的衣橱搭配 <ArrowRight size={16}/></button>
      <div className="look-source">
        <p>原刊造型 · {look.original}</p>
        <a href={look.edition.url+'#page='+look.page} target="_blank" rel="noopener noreferrer">
          {look.edition.title} · PDF 第 {look.page} 页{look.position} <ArrowUpRight size={14}/></a>
      </div>
    </div>
  </article>;
}

export function JournalPage() {
  const {mode} = useMode();
  const study = useLocalStudy();
  const services = useMemo(()=>createServices(mode),[mode]);
  useEffect(()=>()=>services.dispose(),[services]);
  const {data,error,retry} = useWearOverview(services);
  const [season,setSeason] = useState<Season>('春');
  const [active,setActive] = useState<Look>();
  useEffect(()=>{
    function readHash() {
      const selected = seasons.find(name=>'#'+seasonTitles[name].toLowerCase()===location.hash);
      setSeason(selected??'春');
    }
    readHash();
    window.addEventListener('hashchange',readHash);
    return ()=>window.removeEventListener('hashchange',readHash);
  },[]);
  const next = seasons[(seasons.indexOf(season)+1)%seasons.length];
  function change(s:Season) {
    setSeason(s);
    window.history.replaceState(null,'','#'+seasonTitles[s].toLowerCase());
    document.querySelector('.season-nav')?.scrollIntoView({block:'nearest'});
  }
  return <div className="journal">
    <header className="journal-intro">
      <span className="small-caps">Men’s Collection &nbsp; / &nbsp; Vol. 01</span>
      <h1>四季衣志</h1>
      <p>从 Ralph Lauren 原刊选出八套男装，用十二件日常衣物重新搭配。</p>
    </header>
    <nav className="season-nav" aria-label="按季节看穿搭">
      {seasons.map(s=><button type="button" key={s} aria-pressed={s===season} onClick={()=>change(s)}>
        {s}<span>{seasonTitles[s]}</span>
      </button>)}
    </nav>
    {error && <p role="alert">{error} <button type="button" onClick={retry}>重新读取衣橱</button></p>}
    {looks.filter(l=>l.season===season).map(look=>
      <LookSpread key={look.id} look={look} study={study} ready={!!data} open={()=>setActive(look)}/>)}
    <button className="journal-next" type="button" onClick={()=>change(next)}>下一季 · {next} <ChevronRight size={17}/></button>
    <aside className="journal-reading"><h2>读原刊 <em>RL Mag</em></h2>
      {magazine.map(article=><a href={article.url} target="_blank" rel="noopener noreferrer" key={article.title}>
        {article.subtitle}<span>{article.title} <ArrowUpRight size={14}/></span>
      </a>)}
    </aside>
    <p className="ww-caption">WearWise 独立选编。{study?'本机对照图取自原刊。':''}衣橱单品为替代搭配，原刊造型及商品以品牌官网为准。</p>
    {active && data && <TryLook key={mode+'-'+active.id} services={services} look={active}
      recent={data.recent} today={data.today} items={data.garments.filter(g=>isCandidate(g))}
      stats={data.byId} close={()=>setActive(undefined)}/>}
  </div>;
}
