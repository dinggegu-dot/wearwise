'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image as ImageIcon, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Sheet } from '@/shared/ui/sheet';
import { STYLE_TAGS } from '@/shared/domain/tags';
import { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import type { Inspiration } from '@/modules/inspiration';
import { DEMO_INSPIRATION_SAMPLES, createDemoFile, demoAssetUrl, type DemoInspirationSample } from '@/modules/demo';
import { summarizeInspirations } from '@/modules/inspiration/summaries';
import { validateStoredPhoto } from '@/modules/media/browser-image-processor';
import { analyzeInspirationLocally } from '@/modules/inspiration/local-analyzer';
import { callByokInspiration, getByokConfig } from '@/shared/infrastructure/byok-openrouter';

const kinds = { color: '配色', style: '风格', fit: '版型', layering: '层次', scene: '场景' } as const;
type Kind = keyof typeof kinds;
type Status = 'idle' | 'analyzing' | 'saving';

function Card({ item, image, view, edit, remove, useLook }: { useLook:()=>void; item: Inspiration; image: (id: string) => Promise<Blob | undefined>; view: () => void; edit: () => void; remove: () => void }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true, url = '';
    void image(item.imageId).then(blob => { if (active && blob) { url = URL.createObjectURL(blob); setSrc(url); } }).catch(() => {});
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [image, item.imageId]);
  return <article className="inspiration-card">
    {src ? <img src={src} alt={item.name} className="inspiration-card-image" /> : <div className="inspiration-card-image">图片暂不可用</div>}
    <div className="inspiration-card-content">
      <h2>{item.name}</h2>
      <div className="inspiration-card-tags">{item.tags.slice(0, 3).map((tag, index) => <span key={`${tag.text}-${index}`}>{tag.text}</span>)}{item.tags.length > 3 && <span>另有 {item.tags.length - 3} 项</span>}</div>
      <div className="inspiration-card-analysis"><span>搭配笔记</span><p className="inspiration-summary">{item.analysis}</p></div>
      <button className="ww-use-piece" type="button" onClick={useLook}>按这张搭</button>
      <div className="inspiration-actions inspiration-card-actions"><button className="inspiration-view-button" onClick={view}>查看</button><button onClick={edit}>编辑</button><button onClick={remove}>删除</button></div>
    </div>
  </article>;
}

export function InspirationPage() {
  const { mode, engine } = useMode();
  const router = useRouter();
  const [localOnly, setLocalOnly] = useState(false);
  const remote = mode !== 'demo' && !localOnly && (engine === 'cloud' || engine === 'byok');
  const [reference,setReference] = useState<Inspiration>();
  const [selected,setSelected] = useState<string[]>([]);
  const [transferError,setTransferError] = useState('');
  function referenceLook(item:Inspiration) {
    setReference(item); setViewing(undefined);
    setSelected(item.tags.filter(t => !t.kind || ['color','style','layering'].includes(t.kind)).map(t => t.text));
    setTransferError('');
  }
  async function applyReference() {
    if (!reference || !selected.length || saving.current) return;
    saving.current = true; setStatus('saving');
    try {
      const draft = await services.session.getSettingsDraft();
      const pref = draft.preference;
      if (!pref.enabled && (pref.text || pref.imageIds.length || pref.styleTags.length) &&
        !window.confirm('这会重新启用草稿里保留的本次文字、标签和参考图。仍要加入灵感吗？')) return;
      const extra = '参考配色与搭配特点（' + selected.join('、') + '）';
      const text = pref.text.includes(extra) ? pref.text : [pref.text,extra].filter(Boolean).join('，');
      if (text.length > 500) throw new Error('合并后超过 500 字。请减少所选标签，或先精简推荐页里的文字。');
      const styles = STYLE_TAGS.filter(tag => selected.includes(tag));
      const styleTags = [...new Set([...pref.styleTags,...styles])];
      if (styleTags.length > 12) throw new Error('风格标签超过 12 个，请减少选择。');
      await services.session.saveSettingsDraft({ ...draft, preference:{ ...pref, enabled:true, text, styleTags } },draft);
      if (active.current) { setReference(undefined); router.push('/recommendations'); }
    } catch (e) { setTransferError(e instanceof Error ? e.message : '未能保存推荐草稿。'); }
    finally { saving.current = false; setStatus('idle'); }
  }
  const staticPages = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages';
  const services = useMemo(() => createServices(mode), [mode]);
  const image = useCallback((id: string) => services.inspiration.image(id), [services]);
  const [items, setItems] = useState<Inspiration[]>([]);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [name, setName] = useState('');
  const [analysis, setAnalysis] = useState('');
  const [tags, setTags] = useState<Inspiration['tags']>([]);
  const [newTag, setNewTag] = useState('');
  const [newKind, setNewKind] = useState<Kind | ''>('');
  const [editing, setEditing] = useState<Inspiration>();
  const [imageChanged, setImageChanged] = useState(false);
  const [viewing, setViewing] = useState<Inspiration>();
  const [viewImage, setViewImage] = useState('');
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [analyzed, setAnalyzed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const sequence = useRef(0), controller = useRef<AbortController | null>(null), requestId = useRef(''), saving = useRef(false), active = useRef(false);
  const refresh = useCallback(async () => { const list = await services.inspiration.list(); if (active.current) setItems(list); return list; }, [services]);
  const reconcile = useCallback(async () => { await services.preferences.reconcileInspirationSummaries(summarizeInspirations(await services.inspiration.list())); if (active.current) setSummaryError(''); }, [services]);
  useEffect(() => { active.current = true; void refresh().then(reconcile).catch(() => { if (active.current) setSummaryError('灵感归纳暂未更新，请重试。'); }); return () => { active.current = false; sequence.current++; controller.current?.abort(); services.dispose(); }; }, [refresh, reconcile, services]);
  useEffect(() => { if (!file) { setPreview(''); return; } const url = URL.createObjectURL(file); setPreview(url); return () => URL.revokeObjectURL(url); }, [file]);
  useEffect(() => { if (!viewing) { setViewImage(''); return; } let activeView = true, url = ''; void image(viewing.imageId).then(blob => { if (activeView && blob) { url = URL.createObjectURL(blob); setViewImage(url); } }).catch(() => {}); return () => { activeView = false; if (url) URL.revokeObjectURL(url); }; }, [image, viewing]);
  const close = () => { sequence.current++; controller.current?.abort(); controller.current = null; setOpen(false); setViewing(undefined); setEditing(undefined); setFile(undefined); setName(''); setAnalysis(''); setTags([]); setNewTag(''); setNewKind(''); setStatus('idle'); setAnalyzed(false); setFailed(false); setError(''); };
  const choose = (next?: File, replacing = false) => { sequence.current++; controller.current?.abort(); controller.current = null; if (!next) return; if (!replacing) { requestId.current = crypto.randomUUID(); setEditing(undefined); } setImageChanged(replacing); setFile(next); setOpen(true); setViewing(undefined); setName(''); setAnalysis(''); setTags([]); setNewTag(''); setNewKind(''); setStatus('idle'); setAnalyzed(false); setFailed(false); setError(''); void analyze(next); };
  const analyze = async (candidate = file) => {
    if (!candidate) return;
    if (!['image/jpeg','image/png','image/webp'].includes(candidate.type) || !candidate.size ||
      candidate.size > (remote ? 4 : 12) * 1024 * 1024) {
      setFailed(true); setError('请选择不超过 ' + (remote ? 4 : 12) + ' MB 的 JPG、PNG 或 WebP 图片。'); return;
    }
    const current = ++sequence.current; controller.current?.abort(); const abort = new AbortController(); controller.current = abort; setStatus('analyzing'); setAnalyzed(false); setFailed(false); setError('');
    try {
      await validateStoredPhoto(candidate);
      if (current !== sequence.current || abort.signal.aborted || !active.current) return;
      if (staticPages || !remote) {
        const byok = remote && staticPages ? getByokConfig() : null;
        const data = byok
          ? await callByokInspiration(candidate, byok, abort.signal)
          : await analyzeInspirationLocally(candidate, abort.signal, mode === 'demo');
        if (current !== sequence.current || abort.signal.aborted || !active.current) return;
        setName(data.name); setAnalysis(data.analysis); setTags(data.tags); setAnalyzed(true);
      } else {
        const form = new FormData(); form.set('image', candidate); const response = await fetch('/api/inspiration/analyze', { method: 'POST', body: form, signal: abort.signal }); const body = await response.json(); if (!response.ok || body.ok !== true) throw new Error(body.error?.message || 'AI分析失败。'); if (current !== sequence.current || abort.signal.aborted || !active.current) return; setName(body.data.name); setAnalysis(body.data.analysis); setTags(body.data.tags); setAnalyzed(true);
      }
    }
    catch (cause) { if (current === sequence.current && !abort.signal.aborted && active.current) { setFailed(true); setError(cause instanceof Error ? cause.message : 'AI分析失败。'); } }
    finally { if (current === sequence.current && active.current) setStatus('idle'); }
  };
  const trySampleInspiration = async (target?: DemoInspirationSample) => {
    if (saving.current) return;
    const current = ++sequence.current;
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setError('');
    try {
      const existingNames = new Set(items.map(item => item.name));
      const picked =
        target ??
        DEMO_INSPIRATION_SAMPLES.find(sample => !existingNames.has(sample.preset.name)) ??
        DEMO_INSPIRATION_SAMPLES[1];
      const response = await fetch(demoAssetUrl(picked.assetPath),{signal:request.signal});
      if (!response.ok) throw new Error('示例灵感图片加载失败。');
      const blob = await response.blob();
      if (request.signal.aborted || sequence.current!==current || !active.current) return;
      const sampleFile = createDemoFile(picked, blob);
      choose(sampleFile);
    } catch (cause) {
      if (active.current && sequence.current===current && !request.signal.aborted) setError(cause instanceof Error ? cause.message : '示例灵感图片加载失败，请直接上传本地图片。');
    }
  };
  const save = async () => {
    if (!file || !analyzed || status !== 'idle' || saving.current || !name.trim() || !analysis.trim()) return;
    saving.current = true; setStatus('saving'); setError('');
    try { if (editing) await services.inspiration.update(editing.id, { name, tags, analysis }, editing.revision, imageChanged ? file : undefined); else await services.inspiration.create({ name, tags, analysis }, file, requestId.current ||= crypto.randomUUID()); }
    catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : '保存失败，请重试。'); saving.current = false; if (active.current) setStatus('idle'); return; }
    try { close(); await refresh(); } catch { if (active.current) setError('灵感已保存，但列表刷新失败。请刷新页面。'); }
    try { await reconcile(); } catch { if (active.current) setSummaryError('灵感已保存，但归纳失败。请重试归纳。'); }
    saving.current = false; if (active.current) setStatus('idle');
  };
  const edit = async (item: Inspiration) => { const current = ++sequence.current; controller.current?.abort(); try { const blob = await services.inspiration.image(item.imageId); if (!blob) throw new Error('灵感图片不可用，请刷新后重试。'); if (current !== sequence.current || !active.current) return; setViewing(undefined); setEditing(item); setImageChanged(false); setFile(new File([blob], 'inspiration.jpg', { type: blob.type || 'image/jpeg' })); setName(item.name); setTags(item.tags); setAnalysis(item.analysis); setAnalyzed(true); setFailed(false); setOpen(true); } catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : '读取灵感失败。'); } };
  const remove = async (item: Inspiration) => { if (!window.confirm(`删除“${item.name}”？相关自动归纳将重新核对。`)) return; try { await services.inspiration.remove(item.id); } catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : '删除失败。'); return; } setViewing(undefined); try { await refresh(); } catch { if (active.current) setError('灵感已删除，但列表刷新失败。请刷新页面。'); } try { await reconcile(); } catch { if (active.current) setSummaryError('灵感已删除，但归纳未完全更新。请重试归纳。'); } };
  const addTag = () => { const text = newTag.trim(); if (!text || tags.length >= 30) return; setTags(current => [...current, { text, ...(newKind ? { kind: newKind } : {}) }]); setNewTag(''); setNewKind(''); };
  const showSampleStrip = mode === 'demo';
  const availableSamples = DEMO_INSPIRATION_SAMPLES.filter(sample => !items.some(item => item.name === sample.preset.name));
  return <>
    <div className="page-heading inspiration-page-heading"><div><span className="section-kicker">STYLE INSPIRATION</span><h1>穿搭灵感<span className="heading-dot">.</span></h1><p>收藏喜欢的穿搭，记录自己的灵感。</p></div><div className="inspiration-heading-actions">{showSampleStrip && <button type="button" className="secondary-button" disabled={status === 'saving'} onClick={() => void trySampleInspiration()}>试玩示例灵感</button>}<label className="primary-link">＋ 上传灵感<input hidden disabled={status === 'saving'} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choose(event.target.files?.[0]); event.target.value = ''; }} /></label></div></div>
    {mode === 'real' && <div className="ww-analysis-engine">
      {(engine === 'cloud' || engine === 'byok') && <label><input type="checkbox" checked={localOnly} disabled={open}
        onChange={e => setLocalOnly(e.target.checked)}/> 仅在本机取色</label>}
      <p>{remote ? '选择或更换图片后，原图会发给 OpenRouter 分析，可能产生费用。单张上限 4 MB。' :
        '图片仅在本机取色，可手动补充风格与穿法。单张上限 12 MB。'}</p>
    </div>}
    {error && !open && <p role="alert" className="wardrobe-error">{error}</p>}
    {summaryError && <p role="alert" className="wardrobe-error">{summaryError} <button onClick={() => void reconcile().catch(() => setSummaryError('灵感归纳暂未更新，请重试。'))}>重试归纳</button></p>}
    {items.length === 0 && <div className="empty-state"><h2>还没有保存的穿搭灵感</h2><p>上传照片，核对配色或自己写搭配笔记。</p></div>}
    <div className="inspiration-grid gallery-grid">{items.map(item => <Card key={item.id} item={item} useLook={() => referenceLook(item)} image={image} view={() => {sequence.current++; controller.current?.abort();setViewing(item);}} edit={() => void edit(item)} remove={() => void remove(item)} />)}
      {showSampleStrip && availableSamples.map(sample=>
        <button key={sample.id} type="button" className="gallery-sample" disabled={status==='saving'}
          onClick={()=>void trySampleInspiration(sample)}>
          <img src={demoAssetUrl(sample.assetPath)} alt=""/>
          <span className="gallery-caption"><small>男装示例</small><strong>{sample.label}</strong>
            <span>查看示例 ↗</span></span>
        </button>
      )}
    </div>
    {reference && <Sheet title="按这张搭" close={() => setReference(undefined)}>
      <div className="ww-ref-choice">
        <h3>{reference.name}</h3><p>选出这次想借鉴的特点。只会添加到推荐草稿，不会把原图发给模型。</p>
        <div>{(reference.tags.length ? reference.tags.map(t => t.text) : [reference.name]).map((text,index) =>
          <button type="button" key={text+index} aria-pressed={selected.includes(text)}
            onClick={() => setSelected(prev => prev.includes(text) ? prev.filter(t => t!==text) : [...prev,text])}>{text}</button>)}</div>
        {transferError && <p role="alert">{transferError}</p>}
      </div>
      <footer><button className="ww-primary" type="button" disabled={!selected.length || status==='saving'}
        onClick={() => void applyReference()}>带入穿搭推荐</button></footer>
    </Sheet>}
    <p className="inspiration-page-note">保存后作为长期参考，图片保留至你主动删除。<br />图中服饰不会自动加入衣橱。</p>
    {open && <div className="inspiration-backdrop"><section className="inspiration-dialog" role="dialog" aria-modal="true" aria-label={editing ? '编辑灵感' : '上传灵感'}>
      <div className="inspiration-dialog-heading"><h2>{editing ? '编辑穿搭灵感' : '添加穿搭灵感'}</h2><button className="inspiration-close-button" aria-label="关闭" disabled={status === 'saving'} onClick={close}><X size={24} /></button></div>
      <div className="inspiration-editor">
        <div className="inspiration-image-column">{preview ? <img src={preview} alt="灵感预览" className="inspiration-preview" /> : <div className="inspiration-preview">正在读取图片…</div>}<label className="inspiration-change-image"><ImageIcon size={18} /> 更换图片<input disabled={status === 'saving'} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choose(event.target.files?.[0], true); event.target.value = ''; }} /></label></div>
        <div className="inspiration-fields">
          {status === 'analyzing' && <div className="inspiration-analysis-state" role="status"><LoaderCircle className="inspiration-spin" size={34} /><div><h3>{remote ? 'AI分析中' : '正在读取配色'}</h3><p>{remote ? '正在识别配色、风格与搭配特点' : '正在本机处理这张图片'}</p></div></div>}
          {failed && <div className="inspiration-analysis-state inspiration-failed-state" role="alert"><TriangleAlert size={36} /><div><h3>{remote ? 'AI分析失败' : '无法读取配色'}</h3><p>{remote && <span className="inspiration-visually-hidden">AI分析失败。</span>}图片已保留，请重试或更换图片。{error}</p></div></div>}
          {status === 'analyzing' && <div className="inspiration-skeleton" aria-hidden="true"><span>灵感名称</span><div /><span>标签</span><div className="inspiration-skeleton-tags"><i /><i /><i /></div><span>AI分析</span><div className="inspiration-skeleton-analysis"><i /><i /><i /></div></div>}
          {failed && <div className="inspiration-retry-actions"><button disabled={status !== 'idle'} onClick={() => void analyze()}>重新分析/重试</button></div>}
          {status !== 'analyzing' && !failed && <>
            {error && <p role="alert">{error}</p>}
            <label>名称<input maxLength={100} disabled={status !== 'idle' || !analyzed} value={name} onChange={event => setName(event.target.value)} /></label>
            <div className="inspiration-tags-heading">标签</div>
            <div aria-label="灵感标签" className="inspiration-tag-list">{tags.map((tag, index) => <div key={`${tag.text}-${index}`}><span>{kinds[tag.kind as Kind] || '自定义'} · {tag.text}</span><button aria-label={`删除标签 ${index + 1}`} disabled={status !== 'idle'} onClick={() => setTags(current => current.filter((_, position) => position !== index))}><X size={14} /></button></div>)}</div>
            <div className="inspiration-add-tag"><label>新增标签<input maxLength={30} disabled={status !== 'idle' || !analyzed} value={newTag} onChange={event => setNewTag(event.target.value)} /></label><label>标签类型<select disabled={status !== 'idle' || !analyzed} value={newKind} onChange={event => setNewKind(event.target.value as Kind | '')}><option value="">自定义</option>{Object.entries(kinds).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label><button disabled={status !== 'idle' || !analyzed || !newTag.trim() || tags.length >= 30} onClick={addTag}>＋ 添加标签</button></div>
            <small>{!remote && mode === 'real' ? '本机仅取色，其他特点请手动补充。' : ''}只有你确认保存的“喜欢”或“不喜欢”语句才会归纳到偏好。</small>
            <label>分析<textarea maxLength={2000} disabled={status !== 'idle' || !analyzed} value={analysis} onChange={event => setAnalysis(event.target.value)} /></label>
            <p className="inspiration-edit-hint">可以直接修改描述，保存后以你确认的内容为准。</p>
            <button className="inspiration-reanalyze-button" disabled={status !== 'idle'} onClick={() => void analyze()}>重新分析/重试</button>
          </>}
        </div>
      </div>
      <div className="inspiration-dialog-footer"><p>{failed ? '分析完成后才可确认保存。' : '灵感图片长期保留，图中服饰不会自动加入衣橱。'}</p><div><button disabled={status === 'saving'} onClick={close}>取消</button><button className="inspiration-save-button" disabled={status !== 'idle' || !analyzed || !name.trim() || !analysis.trim()} onClick={() => void save()}>{editing ? '保存修改' : '确认保存'}</button></div></div>
    </section></div>}
    {viewing && <div className="inspiration-backdrop"><section className="inspiration-dialog" role="dialog" aria-modal="true" aria-label="查看灵感"><div className="inspiration-dialog-heading"><h2>{viewing.name}</h2><button onClick={() => setViewing(undefined)}>关闭</button></div>{viewImage && <img src={viewImage} alt={viewing.name} className="inspiration-preview" />}<p>{viewing.tags.map(tag => `${kinds[tag.kind as Kind] || '自定义'}：${tag.text}`).join(' · ')}</p><p>{viewing.analysis}</p><div className="inspiration-actions"><button onClick={() => referenceLook(viewing)}>按这张搭</button><button onClick={() => void edit(viewing)}>编辑</button><button onClick={() => void remove(viewing)}>删除</button></div></section></div>}
  </>;
}
