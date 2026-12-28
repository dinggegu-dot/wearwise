import { useMode } from '@/composition/mode-provider';
import { getByokConfig, callByokGarment } from '@/shared/infrastructure/byok-openrouter';
import { recognizeOnDevice } from '@/modules/recognition/local-clip';
import { useEffect, useRef } from 'react';
import { ModelProgressView } from './model-progress';
import { TargetPicker } from './target-picker';
import { BlobImage } from './wardrobe-fields';
import type { UploadTask, UploadTasks } from '../upload-tasks';

const warningFields: Record<string, string> = {
  material: '材质', category: '类别', outerwear: '外套', top: '上衣',
  warmth: '厚薄', light: '轻薄', fit: '版型',
  styleTags: '风格标签', sceneTags: '场景标签',
  styleOther: '其他风格说明', sceneOther: '其他场景说明',
};

function readableWarning(warning: string) {
  return warning.replace(/\b(material|category|outerwear|top|warmth|light|fit|styleTags|sceneTags|styleOther|sceneOther)\b/g,
    field => warningFields[field] ?? field);
}

export function UploadPanel({ task, queue, disabled = false }: { task: UploadTask; queue: UploadTasks; disabled?: boolean }) {
  const {engine,mode} = useMode();
  const byok = engine==='byok' && mode==='real';
  const awaitingTarget = task.status === 'awaiting-target';
  const focusPreview = useRef(false);
  const preview = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!awaitingTarget && focusPreview.current) {
      focusPreview.current = false;
      preview.current?.focus({ preventScroll: true });
    }
  }, [awaitingTarget]);
  if (awaitingTarget && task.file) {
    return <section className="upload-panel" aria-label="选择目标衣物">
      <p className="ww-caption">确认后会把压缩后的整图或框选区域发送给 OpenRouter，可能产生费用。照片中如有他人或私人信息，请先框选衣物。</p>
      <TargetPicker key={task.sequence} file={task.file} onConfirm={crop => { focusPreview.current = true; queue.confirmTarget(task.id, crop); }}/>
    </section>;
  }
  return <section ref={preview} tabIndex={-1} className="upload-panel" aria-label="图片处理与识别">
    <div className="photo-comparison"><figure><figcaption>{task.crop ? '框选的衣物' : '上传图片 · 仅本次预览'}</figcaption><BlobImage blob={task.recognitionImage?.blob ?? task.file} alt={task.crop ? '本次处理的目标衣物' : '上传原图'}/></figure><figure><figcaption>{task.white && (task.imageError || task.preparing) ? '上一次白底图 · 仅供对照' : '白底结果'}</figcaption>{task.white ? <BlobImage blob={task.white.blob} alt="照片预览"/> :
      <div className="wardrobe-image wardrobe-placeholder">{task.imageError ? '未能生成白底图' : '正在生成白底图'}</div>}</figure></div>
    {task.status === 'queued' && <p role="status">已选定目标，等待处理…</p>}
    {task.progress && <ModelProgressView progress={task.progress} stage={task.preparing ? '白底' : '识别'}/>}
    {task.preparing && !task.progress && <p role="status">正在处理图片并移除背景…</p>}
    {task.white && !task.imageError && !task.preparing && <p className="success-text" role="status">白底处理完成，请对照原图检查衣物颜色和细节。</p>}
    {task.imageError && <p className="inline-error" role="alert">{task.imageError}</p>}
    {task.recognizing && (!task.progress || task.source!=='device') && <p role="status">{task.source==='device'?'本机正在比对服饰图文，首次需加载约 89 MB…':task.source==='sample'?'载入预设资料…':'AI 正在识别衣物信息…'}</p>}
    {task.recognized && <p className="success-text" role="status">{task.source==='sample'?'示例资料已载入，白底图与标签为预设，可再用本机模型识别。':task.source==='device'?'本机图文识别完成，请核对类别、颜色和厚薄。':'AI 识别完成，请核对表单信息后保存。'}</p>}
    {task.recognitionError && <p className="inline-error" role="alert">{task.recognitionError}</p>}
    {task.recognizing && task.source==='device' && task.white && !task.preparing &&
      <button type="button" className="ww-link" disabled={disabled} onClick={()=>queue.useManual(task.id)}>停止识别，保留白底图</button>}
    {task.manual && !task.preparing && !task.progress && !task.imageError && !task.recognized && !task.recognizing && <p className="muted">当前使用手动确认资料，未完成真实 AI 识别。</p>}
    {!!task.suggestions?.length && <div className="candidate-picks" aria-label="本机款式候选">
      <p>相近款式 · 点选会更新名称、类别和厚薄</p>
      {task.suggestions.map(item=><button type="button" key={item.name} disabled={disabled || task.status!=='ready'}
        aria-pressed={task.suggestedName===item.name}
        onClick={()=>queue.chooseSuggestion(task.id,item.name)}>{item.name}</button>)}
    </div>}
    {task.white && !task.imageError && !task.recognizing && task.status!=='saved' && <div className="recognize-controls">
      <button className="device-recognize" disabled={disabled || !['ready','failed'].includes(task.status)} type="button"
        onClick={()=>void queue.assist(task.id,'device',recognizeOnDevice)}>{task.source==='device' && task.recognized ? '重新本机识别' : '本机识别'}</button>
      {byok && <button type="button" disabled={disabled || !['ready','failed'].includes(task.status)} onClick={()=>{
        const config=getByokConfig();
        if (config && window.confirm('将这件衣物的白底图发送到 OpenRouter 的 '+config.model+'，可能产生费用。继续吗？'))
          void queue.assist(task.id,'byok',(blob,signal)=>callByokGarment(blob,config,signal));
      }}>云端识别白底图</button>}
      <small>本机识别只读取白底图，首次加载约 89 MB。重新处理后请核对，批量保存前需要重新勾选。</small>
    </div>}
    {task.warnings.length > 0 && <details className="recognition-notes">
      <summary>查看 AI 判断说明（{task.warnings.length} 条）</summary>
      <ul>{task.warnings.map((warning, index) => <li key={index}>{readableWarning(warning)}</li>)}</ul>
    </details>}
    <div className="wardrobe-actions">
    {task.file && queue.requiresTarget && <button type="button" disabled={disabled} onClick={() => queue.changeTarget(task.id)}>重新选择目标</button>}
    <button type="button" disabled={disabled || task.status === 'queued' || task.preparing || task.recognizing} onClick={() => queue.retry(task.id,false,true)}>重新处理白底图</button>
    {!task.manual && <button type="button" disabled={disabled || task.status === 'queued' || task.preparing || task.recognizing} onClick={() => queue.retry(task.id, true)}>重新识别衣物</button>}
    {!task.manual && task.status !== 'queued' && !task.recognized && !task.recognizing && <button type="button" disabled={disabled} onClick={() => queue.useManual(task.id)}>改为手动填写并确认</button>}</div>
  </section>;
}
