import type { Category, Garment, WardrobeService } from '.';
import type { RecognitionCandidate } from '@/modules/recognition';
import type { AssistedCandidate, LocalSuggestion } from '@/modules/recognition/local-clip';
import type { ModelProgress, ReportProgress } from '@/modules/media/model-download';
import type { ImageCrop, PreparedImage } from '@/modules/media/browser-image-processor';
import { blankDraft, checkedDraft, type WardrobeDraft } from './draft';
import { readTags } from './tag-adapter';

export type TaskStatus = 'awaiting-target' | 'queued' | 'processing' | 'ready' | 'failed' | 'saving' | 'saved';
export interface UploadTask {
  id: string; requestId: string; sequence: number; file?: File; filename: string;
  draft: WardrobeDraft; status: TaskStatus; selected: boolean; manual: boolean;
  crop?: ImageCrop; white?: PreparedImage; recognitionImage?: PreparedImage;
  preparing: boolean; recognizing: boolean; recognized: boolean;
  imageError?: string; recognitionError?: string; saveError?: string; warnings: string[];
  saved?: Garment;
  source?:'sample'|'device'|'byok'|'server';
  progress?: ModelProgress;
  suggestions?:LocalSuggestion[];
  suggestedName?:string;
}
interface Ports {
  requireTarget?: boolean;
  backgroundOnline?: boolean;
  sample?:(file:File)=>boolean;
  prepare(file: File, signal: AbortSignal, validated?: (image: PreparedImage) => void, crop?: ImageCrop, report?: ReportProgress): Promise<PreparedImage>;
  recognize?: (image: Blob, signal: AbortSignal, file?: File) => Promise<RecognitionCandidate>;
  canRecognize?: (file: File) => boolean;
  save(draft: WardrobeDraft, white: Blob, requestId: string): ReturnType<WardrobeService['add']>;
}
type AssistedRun = (image:Blob,signal:AbortSignal, report?: ReportProgress)=>Promise<AssistedCandidate>;
type PendingRun = { source:'device'|'byok'; run:AssistedRun; finish:()=>void };
type Runtime = { pending?: PendingRun; abort: AbortController; touched: Set<keyof WardrobeDraft>; initialDraft: WardrobeDraft; whiteOnly?: boolean; recognitionOnly?: boolean };
function styledName(color:string,style:string) {
  return (color.trim()==='不确定'?'':color.trim())+style;
}
const message = (error: unknown) => error instanceof Error ? error.message : '处理失败，请重试。';

// 外部库的推理有可能不响应 abort。即使旧任务迟迟不结束，取消、换图和下一件也能继续。
// 本地传输每次有进度都可续期。云端没有传输回调，维持原有超时限制。
async function waitForStage<T>(parent: AbortSignal, limit: number, message: string,
  start:(signal:AbortSignal, renew:()=>void)=>Promise<T>): Promise<T> {
  parent.throwIfAborted();
  const deadline = new AbortController();
  const signal = AbortSignal.any([parent, deadline.signal]);
  const expire = () => deadline.abort();
  let timer = setTimeout(expire, limit);
  const renew = () => {
    if (signal.aborted) return;
    clearTimeout(timer);
    timer = setTimeout(expire, limit);
  };
  let stop!: () => void;
  const cancelled = new Promise<never>((_,reject) => {
    stop = () => reject(new Error(message));
    signal.addEventListener('abort',stop,{ once:true });
  });
  try {
    return await Promise.race([cancelled,start(signal,renew)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',stop);
  }
}

/** Memory-only queue shared by single and bulk editors. One image/model task at a time.
 * Identity + sequence + abort protect every completion; no UI or persistence side channel.
 */
export class UploadTasks {
  private tasks: UploadTask[] = [];
  private runtime = new Map<string, Runtime>();
  private listeners = new Set<() => void>();
  private running = false;
  private closed = false;
  private saving = false;
  constructor(private readonly ports: Ports) {}
  get requiresTarget() { return this.ports.requireTarget === true; }
  activate() { this.closed = false; }
  snapshot = () => this.tasks;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private emit() { this.tasks = [...this.tasks]; this.listeners.forEach(fn => fn()); }
  private find(id: string) { return this.tasks.find(task => task.id === id); }
  private valid(task: UploadTask, seq: number, abort: AbortController) { return !this.closed && this.find(task.id) === task && task.sequence === seq && !abort.signal.aborted; }
  add(files: File[], category: Category): string[] {
    if (this.closed) return [];
    if (this.tasks.length + files.length > 12) throw new Error('每批最多12张照片，请分批添加。');
    const added = files.map(file => {
      const id = crypto.randomUUID();
      const invalid = !file.size || file.size > 10 * 1024 * 1024;
      const canAutoRecognize = !invalid && Boolean(this.ports.recognize) && (this.ports.canRecognize ? this.ports.canRecognize(file) : true);
      const task: UploadTask = { id, requestId: crypto.randomUUID(), sequence: 0, file: invalid ? undefined : file, filename: file.name, draft: blankDraft(category), status: invalid ? 'failed' : this.ports.requireTarget ? 'awaiting-target' : 'queued', imageError: invalid ? '图片大小须在 10 MB 以内，请更换图片。' : undefined, selected: false, manual: !canAutoRecognize, preparing: false, recognizing: false, recognized: false, warnings: [] };
      this.tasks.push(task); this.runtime.set(id, { abort: new AbortController(), touched: new Set(), initialDraft: task.draft }); return id;
    });
    this.emit(); void this.pump(); return added;
  }
  edit<K extends keyof WardrobeDraft>(id: string, key: K, value: WardrobeDraft[K]) {
    const task = this.find(id); if (!task || task.status === 'saving' || task.status === 'saved') return;
    if (key==='name' || key==='category' || key==='warmth') task.suggestedName=undefined;
    const runtime=this.runtime.get(id)!;
    // 只有当前款式的自动名称随颜色联动。用户已手填的名称（包括清空）始终优先。
    const automatic = key==='color' && !runtime.touched.has('name')
      ? task.suggestions?.find(option=>styledName(task.draft.color,option.name)===task.draft.name) : undefined;
    runtime.touched.add(key);
    task.draft = { ...task.draft, [key]: value };
    if (automatic) task.draft.name=styledName(task.draft.color,automatic.name);
    task.saveError = undefined; this.emit();
  }
  chooseSuggestion(id:string, name:string) {
    const task = this.find(id);
    const option = task?.suggestions?.find(item=>item.name===name);
    if (!task || task.status!=='ready' || !option) return;
    // 款式选择只属于当前照片。换图时不把模型候选当作手填字段带过去。
    task.draft={...task.draft,name:styledName(task.draft.color,name),category:option.category,warmth:option.warmth};
    const touched=this.runtime.get(id)!.touched;
    touched.delete('name'); touched.delete('category'); touched.delete('warmth');
    task.suggestedName=name;
    task.selected=false;
    this.emit();
  }
  seed(id: string, draft: WardrobeDraft, touched: Set<keyof WardrobeDraft>) {
    const task = this.find(id); if (!task) return;
    task.draft = draft;
    const runtime = this.runtime.get(id)!;
    runtime.initialDraft = draft; runtime.touched = new Set(touched); this.emit();
  }
  confirmTarget(id: string, crop?: ImageCrop) {
    const task = this.find(id);
    if (!task?.file || task.status !== 'awaiting-target') return;
    task.crop = crop && { ...crop };
    task.status = 'queued';
    this.emit(); void this.pump();
  }
  changeTarget(id: string) {
    const task = this.find(id);
    if (!this.ports.requireTarget || !task?.file || ['saving', 'saved', 'awaiting-target'].includes(task.status)) return;
    this.resetProcessing(task);
  }
  select(id: string, selected: boolean) { const task = this.find(id); if (task?.status === 'ready') { task.selected = selected; this.emit(); } }
  private settle(task: UploadTask) {
    if (task.preparing || task.recognizing) task.status = 'processing';
    else task.status = !task.imageError && task.white?.backgroundRemoval === 'removed' && (task.recognized || task.manual) ? 'ready' : 'failed';
    if (task.status !== 'ready') task.selected = false;
  }
  useManual(id: string) {
    const task = this.find(id); if (!task || ['saving', 'saved', 'awaiting-target'].includes(task.status)) return;
    if (task.source==='device' && task.recognizing && task.white && !task.preparing) {
      // 取消识别后仍可使用已完成的白底。保留手填字段，迟到的模型结果不能回写。
      task.draft = this.withoutInferred(task);
      task.sequence++;
      this.runtime.get(id)!.abort.abort();
      task.recognizing = false; task.progress = undefined; task.source = undefined;
    }
    task.manual = true; task.recognitionError = undefined;
    if (task.status !== 'queued') this.settle(task);
    this.emit();
  }
  retry(id: string, recognitionOnly = false, whiteOnly = false) {
    const task = this.find(id); if (!task || ['saved','saving','processing','queued','awaiting-target'].includes(task.status)) return;
    if (!task.file) { task.imageError = '请更换有效图片后重试。'; this.emit(); return; }
    const runtime = this.runtime.get(id)!;
    runtime.recognitionOnly = !!(recognitionOnly && task.recognitionImage && this.ports.recognize);
    task.selected = false;
    if (!runtime.recognitionOnly && (task.source==='device' || task.source==='byok')) {
      // 这些判断针对的是之前生成的白底图。重新抠图后只保留用户亲自确认过的字段。
      task.draft = this.withoutInferred(task);
      task.recognized=false;
      task.manual=true;
      task.source=undefined;
      task.suggestions=undefined; task.suggestedName=undefined;
      task.recognitionError=undefined;
      task.warnings=[];
    }
    runtime.whiteOnly = whiteOnly;
    task.status = 'queued'; task.saveError = undefined; this.emit(); void this.pump();
  }
  replace(id: string, file?: File) {
    if (!file) return; // Cancelling a native picker preserves the current task.
    if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('图片大小须在 10 MB 以内。');
    const task = this.find(id); if (!task || task.status === 'saving' || task.status === 'saved') return;
    task.file = file; task.filename = file.name;
    task.manual = !(Boolean(this.ports.recognize) && (this.ports.canRecognize ? this.ports.canRecognize(file) : true));
    this.resetProcessing(task);
  }
  private withoutInferred(task: UploadTask) {
    const runtime = this.runtime.get(task.id)!;
    // Keep user edits and clear values inferred from the previous target.
    const next = { ...runtime.initialDraft };
    for (const key of runtime.touched) Object.assign(next, { [key]: task.draft[key] });
    for (const kind of ['style', 'scene'] as const) {
      if (runtime.touched.has(`${kind}Tags`) || runtime.touched.has(`${kind}Other`)) {
        next[`${kind}Tags`] = task.draft[`${kind}Tags`];
        next[`${kind}Other`] = task.draft[`${kind}Other`];
      }
    }
    return next;
  }
  /** 撤销换图时恢复原有资料，同时保留用户在识别期间明确改过的字段。 */
  discardPhoto(id:string) {
    const task = this.find(id);
    if (!task || task.status==='saving' || task.status==='saved') return;
    const draft = this.withoutInferred(task);
    const touched = new Set(this.runtime.get(id)!.touched);
    this.remove(id);
    return {draft,touched};
  }
  private resetProcessing(task: UploadTask) {
    const runtime = this.runtime.get(task.id)!;
    runtime.pending?.finish(); runtime.pending=undefined;
    runtime.abort.abort(); runtime.whiteOnly = false; runtime.recognitionOnly = false; task.sequence++;
    task.draft = this.withoutInferred(task);
    task.source=undefined;
    task.suggestions=undefined; task.suggestedName=undefined;
    task.progress = undefined; task.crop = undefined; task.white = undefined; task.recognitionImage = undefined;
    task.recognized = false; task.preparing = false; task.recognizing = false; task.imageError = undefined; task.recognitionError = undefined; task.saveError = undefined; task.warnings = [];
    task.status = this.ports.requireTarget ? 'awaiting-target' : 'queued';
    task.selected = false; this.emit(); void this.pump();
  }
  remove(id: string) {
    const task = this.find(id); if (!task || task.status === 'saving') return;
    this.runtime.get(id)?.pending?.finish();
    this.runtime.get(id)?.abort.abort(); this.runtime.delete(id);
    task.sequence++; task.file = undefined; task.recognitionImage = undefined; task.white = undefined;
    this.tasks = this.tasks.filter(task => task.id !== id); this.emit();
  }
  async assist(id:string,source:'device'|'byok',run:AssistedRun) {
    const task=this.find(id);
    if(this.closed || task?.white?.backgroundRemoval!=='removed' || task.imageError || !['ready','failed'].includes(task.status)) return;
    const runtime=this.runtime.get(id)!;
    // 与批量白底共用一个串行队列，避免平行加载多份模型或同时发出多个付费请求。
    task.status='queued';
    task.selected=false;
    task.manual=true;
    task.saveError=undefined;
    return new Promise<void>(finish=>{
      runtime.pending={source,run,finish};
      this.emit();
      void this.pump();
    });
  }
  private async recognize(task: UploadTask,image: PreparedImage,seq:number,runtime:Runtime,
    assist?:AssistedRun, source?:UploadTask['source']) {
    const run = this.ports.recognize;
    if (!run && !assist) return;
    task.source = source ?? (task.file && this.ports.sample?.(task.file) ? 'sample' : 'server');
    task.suggestions=undefined; task.suggestedName=undefined;
    task.warnings=[];
    const abort = runtime.abort;
    task.recognizing = true; task.recognized = false; task.recognitionError = undefined; this.emit();
    try {
      const candidate: AssistedCandidate = await waitForStage(abort.signal,95_000,'AI 识别超时或已取消，请重试或手动填写。',
        (signal,renew) => {
          const report: ReportProgress = progress => {
            if (!this.valid(task,seq,abort) || signal.aborted || !task.recognizing) return;
            renew(); task.progress = progress; this.emit();
          };
          return assist ? assist(image.blob, signal, source==='device' ? report : undefined) : run!(image.blob, signal, task.file);
        });
      if (!this.valid(task, seq, abort)) return;
      const { candidateId: _id, warnings, suggestions, ...fields } = candidate;
      task.suggestions=suggestions;
      const normalized = readTags(fields);
      const proposed: Partial<WardrobeDraft> = { ...fields, styleTags: normalized.styleTags, styleOther: normalized.styleOther };
      // Legacy candidates without scene fields must not erase a saved/manual
      // scene group. The current M04 contract supplies both scene arrays.
      if ('sceneTags' in fields || 'sceneOther' in fields) Object.assign(proposed, { sceneTags: normalized.sceneTags, sceneOther: normalized.sceneOther });
      const next = { ...task.draft };
      for (const key of Object.keys(proposed) as (keyof WardrobeDraft)[]) {
        // 本机模型只判断大类、名称、颜色和厚薄，不清空已有材质、标签及描述。
        if (source==='device' && !['name','category','color','warmth'].includes(key)) continue;
        // Check touched fields at application time, including user deletions during a retry.
        if (!runtime.touched.has(key)) Object.assign(next, { [key]: proposed[key] });
      }
      // Style/other and scene/other are atomic user-edited groups.
      for (const kind of ['style','scene'] as const) if (runtime.touched.has(`${kind}Tags`) || runtime.touched.has(`${kind}Other`)) {
        next[`${kind}Tags`] = task.draft[`${kind}Tags`]; next[`${kind}Other`] = task.draft[`${kind}Other`];
      }
      if (source==='device' && suggestions?.[0] && !runtime.touched.has('name')) {
        next.name=styledName(next.color,suggestions[0].name);
      }
      task.draft = next; task.warnings = warnings; task.recognized = true;
      if (suggestions && !runtime.touched.has('name') && !runtime.touched.has('category') && !runtime.touched.has('warmth')) {
        task.suggestedName=suggestions[0]?.name;
      }
    } catch (error) { if (this.valid(task, seq, abort)) task.recognitionError = message(error); }
    finally {
      if (this.valid(task, seq, abort)) {
        if (source==='device') task.progress = undefined;
        task.recognizing = false; this.emit();
      }
    }
  }
  private async pump() {
    if (this.running || this.closed) return;
    this.running = true;
    try {
      for (let task = this.tasks.find(t => t.status === 'queued'); task && !this.closed; task = this.tasks.find(t => t.status === 'queued')) {
        const runtime = this.runtime.get(task.id)!; runtime.abort.abort(); runtime.abort = new AbortController();
        const abort = runtime.abort, seq = ++task.sequence;
        const pending = runtime.pending;
        runtime.pending=undefined;
        if (pending && task.white) {
          task.status='processing';
          try {
            await this.recognize(task,task.white,seq,runtime,pending.run,pending.source);
            if (this.valid(task,seq,abort)) { this.settle(task); this.emit(); }
          } finally { pending.finish(); }
          continue;
        }
        pending?.finish();
        const recognitionOnly = runtime.recognitionOnly && task.recognitionImage;
        runtime.recognitionOnly = false;
        const needsRecognition = !runtime.whiteOnly && !task.manual && !task.recognized;
        runtime.whiteOnly = false;
        task.status = 'processing'; task.preparing = !recognitionOnly; task.recognizing = false;
        if (!recognitionOnly) task.imageError = undefined;
        if (needsRecognition) task.recognitionError = undefined;
        this.emit();
        if (recognitionOnly) {
          await this.recognize(task, recognitionOnly, seq, runtime);
          if (this.valid(task, seq, abort)) { this.settle(task); this.emit(); }
          continue;
        }
        let recognition: Promise<void> | undefined;
        try {
          const imageTask = task;
          const result = await waitForStage(abort.signal,this.ports.backgroundOnline ? 195_000 : 95_000,
            '白底处理超时，请重试，或移除图片后先手动保存。', (signal,renew) =>
              this.ports.prepare(imageTask.file!, signal, source => {
                if (!this.valid(imageTask,seq,abort) || signal.aborted || !imageTask.preparing) return;
                imageTask.recognitionImage = source;
                if (needsRecognition) recognition = this.recognize(imageTask,source,seq,runtime);
              }, imageTask.crop, progress => {
                if (!this.valid(imageTask,seq,abort) || signal.aborted || !imageTask.preparing) return;
                renew(); imageTask.progress = progress; this.emit();
              }));
          if (this.valid(task, seq, abort)) {
            if (result.backgroundRemoval !== 'removed') task.imageError = '白底处理失败：当前结果仍有原背景，请重试或更换图片，不能保存。';
            else { task.white = result; task.imageError = undefined; }
          }
        } catch (error) { if (this.valid(task, seq, abort)) task.imageError = message(error); }
        finally {
          if (this.valid(task, seq, abort)) { task.preparing = false; task.progress = undefined; this.emit(); }
          // Await recognition too, bounding large image memory and paid-request concurrency to one.
          await recognition;
          if (this.valid(task, seq, abort)) { this.settle(task); this.emit(); }
        }
      }
    } finally { this.running = false; }
  }
  async saveSelected(ids?: string[]): Promise<number> {
    if (this.closed || this.saving) return 0;
    this.saving = true; let savedCount = 0;
    const selected = this.tasks.filter(t => t.status === 'ready' && (ids ? ids.includes(t.id) : t.selected));
    try {
      for (const task of selected) {
        if (this.closed || this.find(task.id) !== task || task.status !== 'ready') continue;
        task.status = 'saving'; task.saveError = undefined; this.emit();
        try {
          const draft = checkedDraft(task.draft);
          if (task.white?.backgroundRemoval !== 'removed') throw new Error('白底图尚未处理成功。');
          task.saved = await this.ports.save(draft, task.white.blob, task.requestId);
          task.status = 'saved'; task.selected = false; task.file = undefined; task.recognitionImage = undefined;
          savedCount++;
        } catch (error) { task.status = 'ready'; task.saveError = `保存失败：${message(error)} 已保留内容，请重试。`; }
        this.emit();
      }
    } finally { this.saving = false; }
    return savedCount;
  }
  dispose() {
    this.closed = true;
    this.runtime.forEach(r => { r.pending?.finish(); r.abort.abort(); }); this.runtime.clear();
    for (const task of this.tasks) { task.sequence++; task.file = undefined; task.white = undefined; task.recognitionImage = undefined; }
    this.tasks = []; this.listeners.clear();
  }
}
