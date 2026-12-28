import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { createServices, Mode } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import { illustration } from '@/composition';
import { DEMO_RAW_GARMENT_SAMPLES, createDemoFile, demoAssetUrl, findDemoRawSample, type DemoRawGarmentSample } from '@/modules/demo';
import type { Category, Garment } from '..';
import { prepareImage, type PreparedImage } from '@/modules/media/browser-image-processor';
import { removeBackgroundOnline } from '@/modules/media/openrouter-background-client';
import { blankDraft, checkedDraft, draftFromGarment, type WardrobeDraft } from '../draft';
import { UploadTasks } from '../upload-tasks';
import { BlobImage, Modal, SavedImage, TagSummary, WardrobeFields, type EditDraft } from './wardrobe-fields';
import { useLocalStudy, studyPieces, studyUrl } from '@/modules/demo/local-study';
import { GarmentCamera } from './garment-camera';
import { recognizeOnDevice } from '@/modules/recognition/local-clip';
import { ModelProgressView } from './model-progress';
import { UploadPanel } from './upload-panel';

type Services = ReturnType<typeof createServices>;
type EditorProps = { services: Services; mode: Mode; category: Category; item?: Garment; onClose: () => void; onSaved: (category?: Category) => Promise<void>; setLocked: (value: boolean) => void };
const IS_STATIC_PAGES = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages';

async function prepareDemoRawSample(
  sample: DemoRawGarmentSample,
  file: File,
  signal: AbortSignal,
  validated?: (image: PreparedImage) => void
): Promise<PreparedImage> {
  if (signal.aborted) throw new DOMException('已取消', 'AbortError');
  const rawBlob = new Blob([await file.arrayBuffer()], { type: 'image/jpeg' });
  if (validated) validated({ blob: rawBlob, width: 900, height: 1200, mime: 'image/jpeg' });
  // 短暂展示「正在提取主体与生成白底图」过程，让访客看清前后变化。
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(resolve, 360);
    signal.addEventListener('abort', () => { window.clearTimeout(timer); reject(new DOMException('已取消', 'AbortError')); }, { once: true });
  });
  const response = await fetch(demoAssetUrl(sample.cutoutPath), { signal });
  if (!response.ok) throw new Error('示例白底图加载失败，请重试。');
  const cutoutBlob = await response.blob();
  return { blob: cutoutBlob, width: 1200, height: 1200, mime: 'image/jpeg', backgroundRemoval: 'removed' };
}

function useQueue(services: Services, mode: Mode, item?: Garment) {
  const { backgroundOnline, recognitionOnline } = useMode();
  // 弹窗打开时确定处理方式。请求途中能力变化，也不能让说明与实际上传位置不一致。
  const [{ online, recognition }] = useState(() => ({
    online: mode === 'real' && !IS_STATIC_PAGES && backgroundOnline,
    recognition: mode === 'real' && !IS_STATIC_PAGES && recognitionOnline
  }));
  const allowDemoRaw = mode === 'demo';
  const [queue] = useState(() => new UploadTasks({
    requireTarget: online || recognition,
    backgroundOnline: online,
    sample:file=>allowDemoRaw && !!findDemoRawSample(file),
    prepare: (file, signal, validated, crop, report) => {
      const sample = allowDemoRaw ? findDemoRawSample(file) : undefined;
      if (sample) return prepareDemoRawSample(sample, file, signal, validated);
      return prepareImage(file, signal, validated, online ? removeBackgroundOnline : undefined, crop, report);
    },
    canRecognize: recognition
      ? () => true
      : allowDemoRaw
        ? file => Boolean(findDemoRawSample(file))
        : undefined,
    recognize: recognition
      ? (blob, signal) => services.recognition.recognize(blob, signal)
      : allowDemoRaw
        ? async (_blob, signal, file) => {
            const sample = file ? findDemoRawSample(file) : undefined;
            if (!sample) throw new Error('当前照片请手动确认标签信息。');
            if (signal.aborted) throw new DOMException('已取消', 'AbortError');
            return { candidateId: crypto.randomUUID(), ...sample.candidate };
          }
        : undefined,
    save: (draft, white, requestId) => item
      ? services.wardrobe.update(item.id, draft, item.revision, { id: requestId, blob: white })
      : services.wardrobe.add({ ...draft, sourceType: mode === 'demo' ? 'demo' : 'photo' }, white, requestId),
  }));
  useEffect(() => { queue.activate(); return () => queue.dispose(); }, [queue]);
  const tasks = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  const processing = online && recognition ? '云端白底与识别' : online ? '云端白底，手动确认资料' :
    recognition ? '本机白底，云端识别' : '本机处理，手动确认资料';
  return { queue, tasks, processing, paid: online || recognition };
}
const hint = '支持 JPG、PNG、WebP，每张不超过 10 MB。原图仅用于本次处理，入库只留白底图和确认后的资料。';
export function WardrobeEditor({ services, mode, category, item, onClose, onSaved, setLocked }: EditorProps) {
  const { queue, tasks, processing, paid } = useQueue(services, mode, item);
  const task = tasks[0];
  const photoInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<WardrobeDraft>(() => item ? draftFromGarment(item) : blankDraft(category));
  const touched = useRef(new Set<keyof WardrobeDraft>());
  const manualDraft = useRef(draft);
  const sampleRequest = useRef<AbortController | undefined>(undefined);
  const [loadingSampleId, setLoadingSampleId] = useState('');
  useEffect(()=>()=>sampleRequest.current?.abort(),[]);
  const [busy, setBusy] = useState(false), busyRef = useRef(false);
  const [error, setError] = useState(''); const requestId = useRef(crypto.randomUUID());
  const loadImage = useRef((id: string) => services.wardrobe.image(id)).current;
  useEffect(() => { setLocked(busy); return () => setLocked(false); }, [busy, setLocked]);
  const current = task?.draft ?? draft;
  const edit: EditDraft = (key, value) => {
    touched.current.add(key);
    if (task) queue.edit(task.id, key, value);
    else {
      manualDraft.current = { ...manualDraft.current, [key]:value };
      setDraft(manualDraft.current);
    }
    setError('');
  };
  const automatic = useRef<File|undefined>(undefined);
  useEffect(()=>{
    if (task && task.status==='ready' && task.file && automatic.current===task.file && task.white) {
      automatic.current=undefined;
      void queue.assist(task.id,'device',recognizeOnDevice);
    }
  },[queue,tasks,task]);
  const cancelSample = () => {
    sampleRequest.current?.abort();
    sampleRequest.current=undefined;
    setLoadingSampleId('');
  };
  const discardPhoto = () => {
    if (!task || busyRef.current) return;
    cancelSample();
    automatic.current=undefined;
    const kept=queue.discardPhoto(task.id);
    if (!kept) return;
    touched.current=kept.touched;
    manualDraft.current=kept.draft;
    setDraft(kept.draft); setError('');
  };
  const choose = (file?: File, auto=false) => {
    if (!file || busyRef.current) return;
    cancelSample(); setError('');
    try {
      automatic.current = auto ? file : undefined;
      const active = queue.snapshot()[0];
      if (active) queue.replace(active.id, file);
      else {
        const id = queue.add([file], category)[0];
        if (id) queue.seed(id,manualDraft.current,touched.current);
      }
    } catch (error) { setError(error instanceof Error ? error.message : '无法选择图片。'); }
  };
  const study = useLocalStudy();
  const loadSample = async (id:string, sample?:DemoRawGarmentSample) => {
    if (busyRef.current || sampleRequest.current || (!sample && (!study || paid))) return;
    const request=new AbortController();
    sampleRequest.current=request;
    setLoadingSampleId(id); setError('');
    try {
      const response = await fetch(sample?demoAssetUrl(sample.rawPath):studyUrl(id),{
        signal:request.signal, credentials:'omit'
      });
      if (!response.ok) throw new Error();
      const blob=await response.blob();
      if (request.signal.aborted || sampleRequest.current!==request) return;
      // 对照图和相机照片走相同处理流程，模型不知道商品标签。
      if (sample) choose(createDemoFile(sample,blob));
      else choose(new File([blob],'catalog.jpg',{type:blob.type}),true);
    } catch {
      if (!request.signal.aborted) setError('示例照片加载失败，请重试。');
    } finally {
      if (sampleRequest.current===request) cancelSample();
    }
  };
  const showRawSamples = !item && !task && mode === 'demo';
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (busyRef.current || sampleRequest.current) return;
    busyRef.current = true; setBusy(true); setLocked(true); setError('');
    try {
      if (task) { if (await queue.saveSelected([task.id]) === 0) return; }
      else {
        const value = checkedDraft(current);
        if (item) await services.wardrobe.update(item.id, value, item.revision);
        else await services.wardrobe.add({ ...value, sourceType: mode === 'demo' ? 'demo' : 'manual' }, illustration(value.category, value.color), requestId.current);
      }
      await onSaved(current.category); onClose();
    } catch (error) { setError(`保存失败，已保留填写内容。${error instanceof Error ? error.message : '请重试。'}`); }
    finally { busyRef.current = false; setBusy(false); setLocked(false); }
  };
  return <Modal title={item ? '编辑衣物' : '添加衣物'} onClose={onClose} busy={busy} wide>
    <form className="garment-editor" onSubmit={save} aria-describedby={error || task?.saveError ? 'wardrobe-form-error' : undefined}>
      <div className="editor-photo-side">
        {loadingSampleId && <p role="status">正在载入示例照片…</p>}
        {task && !loadingSampleId && <UploadPanel task={task} queue={queue} disabled={busy}/>}
        {!task && item && <><SavedImage imageId={item.imageId} load={loadImage} alt="已保存的衣物照片"/><p className="muted">原始照片未保存，重新处理白底图时请再选择照片。</p></>}
        <button type="button" className={task || item ? 'photo-picker' : 'photo-empty'} disabled={busy}
          onClick={() => photoInput.current?.click()}>
          {task || item ? '更换图片' : <><span aria-hidden="true">＋</span><b>选择衣物照片（可选）</b></>}
        </button>
        <GarmentCamera disabled={busy || !!loadingSampleId} cloud={paid} onUse={file=>choose(file,!paid)}/>
        <input ref={photoInput} hidden aria-label="衣物照片（可选）" type="file" disabled={busy} accept="image/jpeg,image/png,image/webp"
          onChange={event => { choose(event.target.files?.[0]); event.target.value = ''; }}/>
        {showRawSamples && study && !paid && <details className="study-samples">
          <summary>试用 Double RL 男装原片 · 仅本机</summary>
          <p>点击单品可实测白底处理和本机图文识别。请核对结果后再保存。</p>
          <div>{studyPieces.map(([id,name])=><button type="button" key={id}
            disabled={busy||!!loadingSampleId} onClick={()=>void loadSample(id)}>
            <img alt="" src={studyUrl(id)}/>{name}
          </button>)}</div>
        </details>}
        {showRawSamples && (
          <div className="raw-sample-strip" aria-label="试玩真实场景原照白底入库">
            <div className="raw-sample-head">
              <strong>用示例照片试一试</strong>
              <span>示例会载入预先处理的白底图和标签，也可以用本机模型重新识别。</span>
            </div>
            <div className="raw-sample-grid">
              {DEMO_RAW_GARMENT_SAMPLES.map(sample => (
                <button
                  key={sample.id}
                  type="button"
                  className="raw-sample-card"
                  disabled={busy || Boolean(loadingSampleId)}
                  onClick={() => void loadSample(sample.id,sample)}
                >
                  <img src={demoAssetUrl(sample.rawPath)} alt={sample.label} />
                  <span>
                    <b>{loadingSampleId === sample.id ? '载入中…' : sample.label}</b>
                    <small>{sample.challenge}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="muted upload-hint">{hint}</p>
        <p className="muted upload-hint">{processing}。{paid ? '使用 OpenRouter 可能产生费用。' : '首次使用白底约 98 MB，图文识别另需约 89 MB。'}</p>
        {task && <button type="button" className="secondary-button" disabled={busy} onClick={discardPhoto}>{item ? '放弃新图片，保留原有白底图' : '移除图片，保留手填内容'}</button>}
      </div>
      <div className="ww-entry-fields">
        <WardrobeFields draft={current} edit={edit} disabled={busy} quickAdd={!item && !task && !loadingSampleId}/>
      </div>
      <div className="editor-footer">
        {(error || task?.saveError) && <p id="wardrobe-form-error" className="inline-error" role="alert">{error || task?.saveError}</p>}
        <p className="muted">请检查图片及全部资料后确认保存。</p><div className="wardrobe-actions"><button type="button" disabled={busy} onClick={onClose}>取消</button><button className="r5-primary" type="submit" disabled={busy || !!loadingSampleId || (!!task && task.status !== 'ready')}>{busy ? '保存中…' : '确认保存'}</button></div>
      </div>
    </form>
  </Modal>;
}
const statusLabels = { 'awaiting-target': '待确认目标衣物', queued: '等待处理', processing: '处理中', ready: '处理成功', failed: '处理失败', saving: '保存中', saved: '已加入衣橱' };
export function BatchEditor({ services, mode, category, onClose, onSaved, setLocked }: Omit<EditorProps, 'item'>) {
  const { queue, tasks, processing, paid } = useQueue(services, mode);
  const [active, setActive] = useState<string>(), [viewOnly, setViewOnly] = useState(false);
  const [busy, setBusy] = useState(false), busyRef = useRef(false);
  const [error, setError] = useState('');
  const selected = tasks.filter(task => task.status === 'ready' && task.selected).length;
  const saved = tasks.filter(task => task.status === 'saved').length;
  const current = tasks.find(task => task.id === active);
  const waiting = tasks.filter(task => task.status === 'awaiting-target');
  useEffect(() => { setLocked(busy); return () => setLocked(false); }, [busy, setLocked]);
  const save = async () => {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setLocked(true);
    try { if (await queue.saveSelected() > 0) await onSaved(); }
    catch { setError('衣物已保存，但列表刷新失败，请关闭后重新读取。'); }
    finally { busyRef.current = false; setBusy(false); setLocked(false); }
  };
  return <Modal title="批量添加衣物" onClose={onClose} busy={busy} wide>
    <p className="muted">每张图片对应一件衣物 · 每批最多12件 · 逐项处理与确认</p>
    <label className="photo-picker">选择多张照片<input type="file" multiple disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={event => {
      const files = Array.from(event.target.files ?? []); event.target.value = ''; if (!files.length) return;
      try { queue.add(files, category); setError(''); } catch (error) { setError(error instanceof Error ? error.message : '无法选择图片。'); }
    }}/></label>
    <p className="muted upload-hint">{hint}{processing}。{paid && '批量确认后将发送每张照片的整幅压缩图或框选区域至 OpenRouter，可能产生费用。'}</p>
    {error && <p role="alert" className="inline-error">{error}</p>}
    {!tasks.length && <div className="batch-empty">选择照片，开始整理这一批衣物。</div>}
    {waiting.length > 1 && <button type="button" className="secondary-button" disabled={busy} onClick={() => {
      for (const task of waiting) queue.confirmTarget(task.id);
    }}>待处理原图均为单件，开始处理</button>}
    <div className="batch-list">{tasks.map(task => <article className="batch-row" key={task.id} data-task-id={task.id}>
      <BlobImage blob={task.white?.blob ?? task.file} alt={`${task.draft.name || task.filename}预览`}/>
      <div className="batch-info"><h3>{task.draft.name || task.filename}</h3><p className={task.status === 'failed' ? 'inline-error' : 'success-text'} role="status">{task.status==='ready' && task.recognitionError ? '白底已完成，请手动核对' : statusLabels[task.status]}</p>
        {task.progress && <ModelProgressView progress={task.progress} stage={task.preparing ? '白底' : '识别'}/>}
        {task.status === 'processing' && !task.progress && <small>{task.preparing ? '白底处理中' : '正在识别资料'}…</small>}
        {task.imageError && <p className="inline-error">{task.imageError}</p>}{task.recognitionError && <p className="inline-error">{task.recognitionError}</p>}{task.saveError && <p className="inline-error" role="alert">{task.saveError}</p>}
      </div>
      <div className="batch-row-actions">
        {task.status === 'awaiting-target' && <button type="button" disabled={busy} onClick={() => { setActive(task.id); setViewOnly(false); }}>确认目标</button>}
        {['ready','failed'].includes(task.status) && <><button type="button" disabled={busy} onClick={() => { setActive(task.id); setViewOnly(true); }}>查看结果</button><button type="button" disabled={busy} onClick={() => { setActive(task.id); setViewOnly(false); }}>编辑</button></>}
        {task.status === 'failed' && <button type="button" disabled={busy} onClick={() => queue.retry(task.id)}>重试</button>}
        {task.status !== 'saved' && <button type="button" disabled={busy} onClick={() => { queue.remove(task.id); if (active === task.id) setActive(undefined); }}>移除</button>}
        <input type="checkbox" aria-label={`选择${task.draft.name || task.filename}`} disabled={busy || task.status !== 'ready'} checked={task.selected} onChange={event => queue.select(task.id, event.target.checked)}/>
      </div>
    </article>)}</div>
    {current && current.status !== 'saved' && <section className="batch-inspector" aria-label="单项检查"><div className="dialog-heading"><h3>检查这件衣物</h3><button type="button" aria-label="关闭单项检查" onClick={() => setActive(undefined)}>×</button></div>
      <UploadPanel task={current} queue={queue} disabled={busy}/>
      <label className="photo-picker">更换这件衣物的图片<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => { try { queue.replace(current.id,event.target.files?.[0]); setError(''); } catch (error) { setError(error instanceof Error ? error.message : '无法选择图片。'); } event.target.value = ''; }}/></label>
      {viewOnly ? <><h3>{current.draft.name || '名称未填写'}</h3><TagSummary value={current.draft}/><p>{current.draft.description || '暂无描述'}</p><button type="button" onClick={() => setViewOnly(false)}>编辑这件衣物</button></> : <WardrobeFields draft={current.draft} edit={(key,value) => queue.edit(current.id, key, value)} disabled={busy}/>}
      <button type="button" className="secondary-button" onClick={() => setActive(undefined)}>完成检查</button>
    </section>}
    <footer className="batch-footer"><p role="status">已选{selected}件{saved > 0 ? ` · 已保存${saved}件，其余项目继续保留` : ''}</p><div className="wardrobe-actions"><button type="button" disabled={busy} onClick={onClose}>{saved ? '完成' : '取消'}</button><button type="button" className="r5-primary" disabled={busy || !selected} onClick={() => void save()}>{busy ? '保存中…' : '保存所选衣物'}</button></div></footer>
  </Modal>;
}
