'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { openingPreviews, type OpeningPhotos } from '../opening';
import { OpeningLook } from './opening-look';
import { JournalCover } from '@/modules/demo/journal-cover';
import { WearDigest, RotationControl } from '@/modules/wear-log/rotation-ui';
import { ArrowRight, Shirt, CalendarDays, RefreshCw, PencilLine, Check } from 'lucide-react';
import { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import { AIRecommendationClientError } from '@/modules/recommendation/ai-client';
import { beijingDate } from '@/shared/domain/beijing-date';
import { ChoiceError, missingPieces, type HomeDraft } from '@/modules/recommendation/choices';
import type { Garment } from '@/modules/wardrobe';
import { fixedForResult, MissingSupport, SelectionEditor, SelectionSummary } from '@/modules/recommendation/ui/selection-editor';
import { DecisionActions } from '@/modules/wear-log/ui';
import { WeatherPanel } from '@/modules/weather/ui/weather-panel';
import { useSharedWeather } from '@/modules/weather/ui/shared-weather';
import { OutfitFlatLay, OutfitGarmentList, OutfitImage } from '@/modules/recommendation/ui';
import type { GarmentSnapshot, OutfitResult } from '@/modules/session';

type Thumbnail = Pick<GarmentSnapshot, 'id' | 'name' | 'imageId'>;
type Action = { kind: 'generate' | 'swap-outfit' | 'swap-item'; target?: string };

export function HomePage({photos}:{photos?:OpeningPhotos}) {
  const { mode, engine } = useMode();
  const opening = mode === 'demo' ? photos : undefined;
  const [previews, setPreviews] = useState<ReadonlyMap<string,string>>();
  const [items, setItems] = useState<Garment[]>([]);
  const [history, setHistory] = useState<OutfitResult[]>([]);
  const [applied, setApplied] = useState<HomeDraft>();
  const [draft, setDraft] = useState<HomeDraft>();
  const [editing, setEditing] = useState(false);
  const [today, setToday] = useState(() => beijingDate());
  const sharedWeather = useSharedWeather();
  const services = useMemo(() => createServices(mode), [mode]);
  const [current, setCurrent] = useState<OutfitResult>();
  const [total, setTotal] = useState<number>(), [thumbnails, setThumbnails] = useState<Thumbnail[]>([]);
  const [status, setStatus] = useState<{ deleted: GarmentSnapshot[]; paused: GarmentSnapshot[] }>();
  const [ready, setReady] = useState(false), [readError, setReadError] = useState(''), [error, setError] = useState('');
  const [requestId, setRequestId] = useState('');
  const [gap,setGap] = useState<HomeDraft>();
  const [busy, setBusy] = useState<Action>(), [retry, setRetry] = useState<Action>();
  const alive = useRef(false), reads = useRef(0), operation = useRef<AbortController | undefined>(undefined);
  const loadImage = useCallback((id: string) => services.wardrobe.image(id), [services]);
  const refresh = useCallback(async () => {
    const seq = ++reads.current;
    try {
      const [home, counts, thumbs, candidates] = await Promise.all([
        services.session.readHome(), services.wardrobe.counts(), services.wardrobe.thumbnails(3), services.wardrobe.candidates()
      ]);
      const state = home.current ? await services.session.resultStatus(home.current) : undefined;
      if (!alive.current || seq !== reads.current) return;
      if (opening) setPreviews(openingPreviews(opening, home.home, home.current, candidates));
      setItems(candidates); setApplied(home.home?.applied); setHistory(home.results ?? []); setToday(beijingDate());
      setCurrent(home.current); setTotal(counts.total); setThumbnails(thumbs); setStatus(state); setReady(true); setReadError('');
    } catch { if (alive.current && seq === reads.current) setReadError('首页数据读取失败，请重试。'); }
  }, [services, opening]);
  useEffect(() => {
    alive.current = true; void refresh();
    const read = () => { void refresh(); };
    const visibility = () => { if (document.visibilityState === 'visible') read(); };
    const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(`wearwise-${mode}`);
    if (channel) channel.onmessage = read;
    const timer = window.setInterval(read, 30000);
    window.addEventListener('focus', read); document.addEventListener('visibilitychange', visibility);
    return () => {
      alive.current = false; reads.current++; operation.current?.abort(); operation.current = undefined;
      channel?.close(); window.clearInterval(timer); window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', visibility); services.dispose();
    };
  }, [services, mode, refresh]);
  const run = async (action: Action) => {
    if (operation.current || !ready || !sharedWeather.ready || sharedWeather.savingCity) return;
    const controller = new AbortController(); operation.current = controller; setBusy(action); setGap(undefined); setError(''); setRequestId(''); setRetry(undefined);
    try {
      await sharedWeather.waitForCity(); controller.signal.throwIfAborted();
      const options = { expectedEngine:engine, signal: controller.signal, expectedResultId: current?.id ?? null };
      const result = action.kind === 'generate' ? await services.recommendationCore.generateHome({ ...options, draft: draft ?? applied })
        : action.kind === 'swap-outfit' ? await services.recommendationCore.swapHomeOutfit(options)
        : await services.recommendationCore.swapHomeItem(action.target!, options);
      if (!alive.current || operation.current !== controller || controller.signal.aborted) return;
      if (result.status !== 'committed') {
        if (result.status === 'insufficient-wardrobe') setGap(action.kind === 'generate' ? request : applied ?? {text:''});
        setError(result.message);
      }
      else {
        if (action.kind === 'generate') { setDraft(undefined); setEditing(false); }
        setToday(beijingDate());
        await refresh();
      }
    } catch (error) {
      if (alive.current && operation.current === controller && !controller.signal.aborted) {
        setError(error instanceof Error ? error.message : '今日穿搭操作失败，请重试。');
        if ((error instanceof ChoiceError || error instanceof AIRecommendationClientError) && error.code === 'MISSING_PIECES')
          setGap(action.kind === 'generate' ? request : applied ?? {text:''});
        if (error instanceof AIRecommendationClientError && error.requestId && error.status !== 422) setRequestId(error.requestId);
        if (!(error instanceof ChoiceError) && (!(error instanceof AIRecommendationClientError) || error.retryable)) setRetry(action);
      }
    } finally {
      if (operation.current === controller) { operation.current = undefined; if (alive.current) setBusy(undefined); }
    }
  };
  const disabled = !ready || !sharedWeather.ready || sharedWeather.savingCity || !!busy;
  const request = draft ?? applied ?? { text:'' };
  const missing = missingPieces(items);
  const day = current?.basis.weather?.date ?? (current && beijingDate(current.createdAt));
  const stale = !!day && day !== today;
  const changedCity = current?.basis.weather && current.basis.weather.city !== sharedWeather.city;
  const currentDay = new Date(today + 'T12:00:00+08:00').toLocaleDateString('zh-CN', {
    month:'long', day:'numeric', weekday:'long', timeZone:'Asia/Shanghai'
  });
  const displayConditions = (source?:HomeDraft) => ({
    selection:source?.selection, preference:source?.text ? { text:source.text, imageIds:[] } : undefined
  });
  const editor = <form className="ww-home-editor" onSubmit={e => { e.preventDefault(); void run({kind:'generate'}); }}>
    <label>今天怎么穿
      <textarea value={request.text} maxLength={500} disabled={disabled}
        placeholder="例如，上班要走很多路，不穿小白鞋"
        onChange={e => setDraft({ ...request, text:e.target.value })}/>
    </label>
    <SelectionEditor items={items} load={loadImage} disabled={disabled} selection={request.selection}
      conditions={displayConditions(request)} change={selection => setDraft({...request,selection})}/>
    <div className="ww-actions">
      <button type="submit" aria-label={current ? '按新要求搭配' : '生成今日穿搭'} className="ww-primary" disabled={disabled}>{busy?.kind === 'generate' ? '正在搭配…' : current ? '按新要求搭配' : '生成今日穿搭'}<ArrowRight size={16}/></button>
      {current && <button type="button" className="ww-link" disabled={disabled} onClick={() => { setDraft(undefined); setEditing(false); }}>取消</button>}
    </div>
    <small>只用于首页。{engine === 'byok' || engine === 'cloud' ? '生成会使用云端推荐。' : '可随时调整。'}</small>
  </form>;
  if (opening && !ready && !readError) return <OpeningLook photos={opening}/>;
  return <div className="ww-home">
    {mode==='demo' && <JournalCover/>}
    <section aria-label="今日穿搭" aria-busy={!!busy} className="ww-today">
      <div className="ww-home-title">
        <div>
          <span className="ww-kicker"><CalendarDays size={14}/>{currentDay}</span>
          <h1>{current ? stale ? '上次的穿搭' : '今日穿搭' : total === 0 ? '让穿搭变简单' : '今天穿什么'}<i>.</i></h1>
        </div>
        <WeatherPanel/>
      </div>
      {readError && <div role="alert">{readError} <button onClick={() => void refresh()}>重试读取</button></div>}
      {!ready && !readError && <p role="status">正在读取首页…</p>}
      {ready && <div className={'ww-look' + (!current ? ' ww-look-empty' : '')}>
        {current ? <div className="ww-canvas" data-opening={!!previews?.size}>
          <div className="ww-canvas-top"><span>{mode === 'demo' ? '示例衣橱' : '我的衣橱'} / {current.snapshots.length} 件</span>
            <span>{history.length > 1 ? '本轮第 ' + history.length + ' 套' : current.basis.knowledgeVersion?.startsWith('local-') ?
              '免 Key 推荐' : current.basis.knowledgeVersion ? '云端推荐' : mode === 'demo' ? '示例搭配' : '搭配预览'}</span>
          </div>
          <OutfitFlatLay result={current} load={loadImage} previews={previews}/>
        </div> : <div className="ww-first">
          <Shirt size={44} strokeWidth={1.1}/>
          <h2>{total === 0 ? '你的衣橱还是空的' : missing ? '还差几件' : '衣橱准备好了'}</h2>
          <p>{total === 0 ? '添加衣物后，为你生成今日穿搭' : missing ? '还缺可用的' + missing : '从已保存的单品里，挑出适合今天的一套。'}</p>
          <div className="ww-checklist">{[['top','上衣'],['bottom','下装'],['shoes','鞋履']].map(([slot,label]) => {
            const ok = items.some(g => g.category === slot || (slot !== 'shoes' && g.category === 'dress'));
            return <span key={slot} data-ready={ok}>{ok && <Check size={14}/>}{label}</span>;
          })}</div>
          {items.some(g=>g.category==='dress') && <small>也可以选已有的连衣裙搭配一双鞋。</small>}
          {missing && <Link href="/wardrobe" className="ww-primary">添加衣物 <ArrowRight size={16}/></Link>}
        </div>}

        <div className="ww-look-details">
          {(stale || changedCity) && current && <div className="ww-warning">
            <p>这套用了{current.basis.weather?.city} {day} 的天气。今天的选择需重新确认。</p>
            <button className="ww-secondary" disabled={disabled} onClick={() => void run({kind:'generate'})}>按今天的天气重新搭配</button>
          </div>}
          {current && <div className="ww-detail-heading">
            <h2>{applied?.text ? '按你的要求搭配' : '搭配清单'}</h2>
            <button className="ww-link" type="button" aria-expanded={editing} disabled={disabled} onClick={() => setEditing(!editing)}>
              <PencilLine size={16}/>{editing ? '收起要求' : draft ? '继续编辑' : '调整要求'}
            </button>
          </div>}
          {current && !editing && draft && <p className="ww-warning">新要求尚未应用。继续编辑后按新要求搭配。</p>}
          {current && !editing && applied && <div className="ww-applied">
            {applied.text && <p>{applied.text}</p>}
            <SelectionSummary items={items} conditions={displayConditions(applied)}/>
          </div>}
          {((current && editing) || (!current && !!total)) && editor}
          {busy && <p className="ww-progress" role="status">{busy.kind === 'swap-item' ? '正在寻找替代衣物…' : '正在为你搭配…'}</p>}
          {error && <div role="alert" className="ww-warning"><p>{error}</p>
            {gap && <MissingSupport wardrobe={services.wardrobe} conditions={displayConditions(gap)} edit={() => {
              setEditing(true); setError(''); setGap(undefined);
              requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.ww-home-editor textarea')?.focus());
            }}/>}
            {requestId && <small>请求编号 {requestId}</small>}
            {retry && <button className="ww-secondary" disabled={disabled} onClick={() => void run(retry)}>重试搭配</button>}</div>}
          <DecisionActions home current={current} services={services} items={items} results={history} disabled={disabled}>
            {current && <button className="ww-secondary" disabled={disabled} onClick={() => void run({kind:'swap-outfit'})}><RefreshCw size={16}/>换一套</button>}
          </DecisionActions>
          {current ? <>
            <OutfitGarmentList result={current} load={loadImage} title="今日穿搭单品" disabled={disabled}
              fixed={fixedForResult(current.snapshots,displayConditions(applied))} onSwapItem={target => void run({ kind:'swap-item', target })}
              swappingGarmentId={busy?.kind === 'swap-item' ? busy.target : undefined}/>
            <RotationControl services={services} disabled={disabled} onApply={()=>void run({kind:'generate'})} compact/>
            <div className="ww-rationale">
              <p className="home-reason">{current.reason}</p>
              <p className="home-basis">生成依据：{current.basis.label}{current.basis.weather?.source === 'example' ? ' · 示例天气' : ''}</p>
            </div>
            {!!status?.deleted.length && <p role="status">存在已删除衣物：{status.deleted.map(item => item.name).join('、')}。下次生成新一套搭配时不再使用。</p>}
            {!!status?.paused.length && <p role="status">存在已暂停搭配衣物：{status.paused.map(item => item.name).join('、')}。暂停期间不再作为新候选。</p>}
          </> : !total && <div className="ww-onboard">
            <h2>先从常穿的几件开始</h2>
            <p>在衣橱添加上衣、下装和鞋。可以先填名称、颜色和类别，照片以后再补。</p>
            <p>想先看看效果，可以从页面顶部切换到示例模式，你的衣橱会单独保存。</p></div>}
          <Link href="/recommendations" className="ww-link ww-more">进入穿搭推荐 <ArrowRight size={15}/></Link>
        </div>
      </div>}
    </section>
    <WearDigest services={services}/>
    {mode==='real' && <JournalCover compact/>}
    <section className="ww-closet-strip" aria-label="衣橱概况">
      <div>
        <span className="ww-kicker">我的衣橱</span>
        <strong>{total === undefined ? '正在读取衣橱…' : total + ' 件衣物'}</strong>
      </div>
      <div className="ww-thumbs">{thumbnails.map(item => <OutfitImage key={item.id} item={item} load={loadImage}/>)}</div>
      <Link href="/wardrobe" className="ww-link">进入我的衣橱 <ArrowRight size={15}/></Link>
    </section>
  </div>;
}
