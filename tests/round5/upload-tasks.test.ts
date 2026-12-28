import { describe, expect, it, vi } from 'vitest';
import { UploadTasks } from '@/modules/wardrobe/upload-tasks';
import type { PreparedImage } from '@/modules/media/browser-image-processor';
import type { RecognitionCandidate } from '@/modules/recognition';
import type { Garment } from '@/modules/wardrobe';
import { blankDraft } from '@/modules/wardrobe/draft';
const image = (backgroundRemoval: 'removed' | 'fallback' = 'removed'): PreparedImage => ({ blob: new Blob(['white'], { type: 'image/jpeg' }), width: 10, height: 10, mime: 'image/jpeg', backgroundRemoval });
const photo = (name = 'photo.jpg') => new File(['photo'], name, { type: 'image/jpeg' });
const candidate = (name = 'AI名称'): RecognitionCandidate => ({ candidateId: crypto.randomUUID(), name, category: 'outerwear', color: '白色', fit: '宽松', warmth: 'medium', material: '不确定', styleTags: ['Minimalist Style'], sceneTags: [], styleOther: [], sceneOther: [], description: '描述', warnings: [] });
function gate<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const saved = (id: string) => ({ id } as Garment);
const ready = async (q: UploadTasks, count = 1) => vi.waitFor(() => expect(q.snapshot().filter(t => t.status === 'ready')).toHaveLength(count));
const named = (q: UploadTasks, id: string) => q.edit(id, 'name', id);

describe('single/bulk task lifecycle', () => {
  it('an empty or oversized file fails independently without rejecting valid bulk files', async () => {
    const prepare = vi.fn(async () => image()); const huge = photo('huge.jpg'); Object.defineProperty(huge,'size',{value:10*1024*1024+1});
    const queue = new UploadTasks({ prepare, save: vi.fn() });
    queue.add([photo(),new File([],'empty.jpg',{type:'image/jpeg'}),huge], 'top'); await ready(queue);
    expect(queue.snapshot().map(t=>t.status)).toEqual(['ready','failed','failed']); expect(prepare).toHaveBeenCalledTimes(1); expect(queue.snapshot()[2].file).toBeUndefined(); queue.dispose();
  });
  it('bounds concurrency, keeps mixed rows, partially saves only selected successes and never saves fallback', async () => {
    const wait = gate<PreparedImage>(); let active = 0, peak = 0;
    const save = vi.fn(async (_draft, _white, id) => saved(id));
    const queue = new UploadTasks({ prepare: async file => { active++; peak = Math.max(peak, active); const out = file.name === 'hold.jpg' ? await wait.promise : image(file.name === 'fail.jpg' ? 'fallback' : 'removed'); active--; return out; }, save });
    const ids = queue.add([photo('one.jpg'), photo('fail.jpg'), photo('hold.jpg')], 'bottom'); ids.forEach(id => named(queue,id));
    await vi.waitFor(() => expect(queue.snapshot().map(t => t.status)).toEqual(['ready','failed','processing']));
    expect(queue.snapshot()[0].draft.category).toBe('bottom'); queue.select(ids[0], true); queue.select(ids[1], true);
    expect(await queue.saveSelected()).toBe(1); expect(save).toHaveBeenCalledTimes(1);
    expect(queue.snapshot().map(t => t.status)).toEqual(['saved','failed','processing']);
    expect(queue.snapshot()[0].file).toBeUndefined(); expect(peak).toBe(1);
    await queue.saveSelected([ids[0],ids[1]]); expect(save).toHaveBeenCalledTimes(1);
    wait.resolve(image()); await ready(queue); expect(queue.snapshot()[1].imageError).toContain('原背景'); queue.dispose();
  });
  it('keeps per-item save errors, stable requestIds and handles simultaneous save clicks', async () => {
    const wait = gate<Garment>(); let calls = 0;
    const save = vi.fn(async (_draft,_white,id) => { calls++; if (calls === 1) return wait.promise; if (calls === 2) throw new Error('quota'); return saved(id); });
    const queue = new UploadTasks({ prepare: async () => image(), save });
    const ids = queue.add([photo(),photo()], 'top'); ids.forEach(id => { named(queue,id); }); await ready(queue,2); ids.forEach(id => queue.select(id,true));
    const requestIds = queue.snapshot().map(t => t.requestId);
    const first = queue.saveSelected(); expect(await queue.saveSelected()).toBe(0); wait.resolve(saved(requestIds[0])); expect(await first).toBe(1);
    expect(queue.snapshot()[1].saveError).toContain('quota'); expect(queue.snapshot()[1].selected).toBe(true);
    expect(await queue.saveSelected()).toBe(1); expect(save.mock.calls.map(call => call[2])).toEqual([requestIds[0],requestIds[1],requestIds[1]]); queue.dispose();
  });
  it('late AI and retry preserve user edits and deleted tags at application time', async () => {
    const ai = gate<RecognitionCandidate>();
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize: async () => ai.promise, save: async (_d,_w,id) => saved(id) });
    const [id] = queue.add([photo()], 'top'); queue.edit(id,'name','用户名称'); queue.edit(id,'styleTags',[]); queue.edit(id,'sceneTags',['学习']);
    ai.resolve({ ...candidate(), styleOther: ['Y2K'], sceneTags: ['上班','其他'], sceneOther: ['音乐节'] }); await ready(queue);
    expect(queue.snapshot()[0].draft).toMatchObject({ name:'用户名称',styleTags:[],sceneTags:['学习'],styleOther:[],color:'白色',category:'outerwear' });
    queue.retry(id,true); await ready(queue); expect(queue.snapshot()[0].draft.styleTags).toEqual([]); queue.dispose();
  });
  it('an older AI candidate without scene fields preserves the existing untouched scene group', async () => {
    const ai = gate<RecognitionCandidate>();
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize: async () => ai.promise, save: vi.fn() });
    const [id] = queue.add([photo()], 'top');
    queue.seed(id, { ...blankDraft(), sceneTags: ['学习','其他'], sceneOther: ['音乐节'] }, new Set());
    const { sceneTags: _sceneTags, sceneOther: _sceneOther, ...legacy } = candidate();
    ai.resolve(legacy as RecognitionCandidate); await ready(queue);
    expect(queue.snapshot()[0].draft).toMatchObject({ sceneTags: ['学习','其他'], sceneOther: ['音乐节'], styleTags: ['简约风'] }); queue.dispose();
  });
  it('replacement ignores the old request even when its provider ignores AbortSignal', async () => {
    const old = gate<RecognitionCandidate>();
    const recognize = vi.fn().mockImplementationOnce(() => old.promise).mockResolvedValue(candidate('新图'));
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize, save: async (_d,_w,id) => saved(id) });
    const [id] = queue.add([photo('old.jpg')], 'top'); queue.replace(id,photo('new.jpg'));
    old.resolve(candidate('旧图')); await ready(queue); expect(queue.snapshot()[0].draft.name).toBe('新图'); expect(queue.snapshot()[0].sequence).toBeGreaterThan(1); queue.dispose();
  });
  it('recognition failure requires explicit manual confirmation, processing never counts as success', async () => {
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize: async () => { throw new Error('识别失败'); }, save: async (_d,_w,id) => saved(id) });
    const [id] = queue.add([photo()], 'top'); named(queue,id);
    await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed')); expect(await queue.saveSelected([id])).toBe(0);
    queue.useManual(id); await ready(queue); expect(await queue.saveSelected([id])).toBe(1); queue.dispose();
  });
  it('a failed recognition retry cannot reuse the earlier success flag', async () => {
    const recognize = vi.fn().mockResolvedValueOnce(candidate()).mockRejectedValueOnce(new Error('retry failed'));
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize, save: vi.fn() });
    const [id] = queue.add([photo()], 'top'); await ready(queue); queue.retry(id,true);
    await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed'));
    expect(queue.snapshot()[0].recognized).toBe(false); expect(queue.snapshot()[0].draft.name).toBe('AI名称'); expect(await queue.saveSelected([id])).toBe(0); queue.dispose();
  });
  it('white-only reprocessing does not spend another AI call or fake a failed recognition success', async () => {
    const recognize = vi.fn().mockRejectedValue(new Error('AI unavailable'));
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize, save: vi.fn() });
    const [id] = queue.add([photo()], 'top'); await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed'));
    queue.retry(id,false,true); await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed'));
    expect(recognize).toHaveBeenCalledTimes(1); expect(queue.snapshot()[0].recognitionError).toContain('AI unavailable'); queue.dispose();
  });
  it('cancel picker retains state; remove/dispose release originals and forbid late writes', async () => {
    const wait = gate<PreparedImage>(); const save = vi.fn();
    const queue = new UploadTasks({ prepare: async () => wait.promise, save });
    const [id] = queue.add([photo()], 'top'); const task = queue.snapshot()[0]; queue.replace(id,undefined); expect(task.file?.name).toBe('photo.jpg');
    queue.dispose(); wait.resolve(image()); await Promise.resolve(); expect(task.file).toBeUndefined(); expect(queue.snapshot()).toEqual([]); expect(await queue.saveSelected([id])).toBe(0); expect(save).not.toHaveBeenCalled();
  });
  it('reprocessing failure keeps an old preview but cannot pass as a successful replacement', async () => {
    let calls = 0;
    const queue = new UploadTasks({ prepare: async () => image(++calls === 1 ? 'removed' : 'fallback'), save: vi.fn() });
    const [id] = queue.add([photo()], 'top'); await ready(queue); queue.retry(id);
    await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed')); expect(queue.snapshot()[0].white).toBeDefined(); expect(await queue.saveSelected([id])).toBe(0); queue.dispose();
  });
  it('preserves the white-background failure after a successful recognition retry', async () => {
    let prepares = 0;
    const recognize = vi.fn().mockResolvedValue(candidate());
    const queue = new UploadTasks({
      prepare: async (_file, _signal, validated) => {
        validated?.(image());
        return image(++prepares === 1 ? 'removed' : 'fallback');
      }, recognize, save: vi.fn(),
    });
    const [id] = queue.add([photo()], 'top');
    await ready(queue);
    queue.retry(id, false, true);
    await vi.waitFor(() => expect(queue.snapshot()[0].status).toBe('failed'));
    queue.retry(id, true);
    await vi.waitFor(() => expect(queue.snapshot()[0]).toMatchObject({ status: 'failed', recognized: true }));
    expect(queue.snapshot()[0].imageError).toContain('白底处理失败');
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(await queue.saveSelected([id])).toBe(0);
    queue.dispose();
  });
  it('times out an unresponsive AI without hanging the remaining queue', async () => {
    vi.useFakeTimers();
    const queue = new UploadTasks({ prepare: async (_f,_s,validated) => { validated?.(image()); return image(); }, recognize: async () => new Promise(() => {}), save: vi.fn() });
    queue.add([photo()], 'top'); await vi.advanceTimersByTimeAsync(95_001);
    expect(queue.snapshot()[0].status).toBe('failed'); expect(queue.snapshot()[0].recognitionError).toContain('超时'); queue.dispose(); vi.useRealTimers();
  });
});

describe('白底图文识别与手改字段',()=>{
  it('移除照片只保留手填资料。白底识别看不到原图，迟到的结果不能覆盖用户输入',async()=>{
    const white = image();
    const job = gate<RecognitionCandidate>();
    const queue = new UploadTasks({prepare:async()=>white,save:vi.fn()});
    const [id] = queue.add([photo()],'top');
    queue.seed(id,{...blankDraft('top'),name:'原来的领口衬衫'},new Set());
    await ready(queue);
    const run=vi.fn(async (_image:Blob,_signal:AbortSignal)=>job.promise);
    const pending=queue.assist(id,'device',run);
    expect(run.mock.calls[0]).toEqual([white.blob,expect.any(AbortSignal),expect.any(Function)]);
    queue.edit(id,'color','海蓝');
    job.resolve(candidate('换图的夹克'));
    await pending;
    expect(queue.snapshot()[0].draft).toMatchObject({name:'换图的夹克',color:'海蓝',category:'outerwear'});
    expect(queue.discardPhoto(id)?.draft).toMatchObject({name:'原来的领口衬衫',color:'海蓝',category:'top'});
    expect(queue.snapshot()).toHaveLength(0);
    queue.dispose();
  });

  it('白底重做撤销勾选、清除旧的图文判断并保留人工编辑，不重发云端请求',async()=>{
    const queue=new UploadTasks({prepare:async()=>image(),save:vi.fn()});
    const [id]=queue.add([photo()],'top');
    await ready(queue);
    const run=vi.fn(async()=>candidate());
    await queue.assist(id,'byok',run);
    queue.edit(id,'material','棉');
    queue.select(id,true);
    queue.retry(id,false,true);
    expect(queue.snapshot()[0].selected).toBe(false);
    await ready(queue);
    expect(run).toHaveBeenCalledTimes(1);
    expect(queue.snapshot()[0]).toMatchObject({recognized:false,selected:false,manual:true,warnings:[]});
    expect(queue.snapshot()[0].draft).toMatchObject({name:'',category:'top',material:'棉'});
    expect(await queue.saveSelected()).toBe(0);
    queue.dispose();
  });

  it('多件识别仍然串行。取消排队及替换图片时旧结果都不生效',async()=>{
    const queue=new UploadTasks({prepare:async()=>image(),save:vi.fn()});
    const [a,b,c]=queue.add([photo(),photo(),photo()],'top');
    await ready(queue,3);
    const first=gate<RecognitionCandidate>();
    const later=vi.fn(async()=>candidate('仅执行一次'));
    const one=queue.assist(a,'device',async()=>first.promise);
    const two=queue.assist(b,'device',later);
    const three=queue.assist(c,'byok',later);
    expect(later).not.toHaveBeenCalled();
    queue.remove(c); await three;
    queue.replace(a,photo('new.jpg'));
    first.resolve(candidate('旧图'));
    await Promise.all([one,two]); await ready(queue,2);
    expect(later).toHaveBeenCalledTimes(1);
    expect(queue.snapshot().map(t=>t.draft.name)).toEqual(['','仅执行一次']);
    queue.dispose();
  });

  it('模型失败还能手动确认，白底失败不能使用识别或保存',async()=>{
    const queue=new UploadTasks({prepare:async f=>image(f.name==='bad.jpg'?'fallback':'removed'),save:vi.fn()});
    const [good,bad]=queue.add([photo(),photo('bad.jpg')],'top');
    await ready(queue);
    const fail=vi.fn(async()=>{throw Error('识别失败');});
    await queue.assist(bad,'byok',fail);
    await queue.assist(good,'device',fail);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(queue.snapshot()[0]).toMatchObject({manual:true,status:'ready',recognitionError:'识别失败'});
    expect(queue.snapshot()[1]).toMatchObject({status:'failed'});
    expect(await queue.saveSelected([bad])).toBe(0);
    queue.dispose();
  });
});

it('候选款式只属于当前照片，切换图片不保留旧款，用户手填内容仍在',async()=>{
  const queue=new UploadTasks({prepare:async()=>image(),save:vi.fn()});
  const [id]=queue.add([photo()],'top');
  await ready(queue);
  queue.edit(id,'description','自己写的');
  await queue.assist(id,'device',async()=>({...candidate('紫色牛仔夹克'),color:'紫色',
    suggestions:[{name:'牛仔夹克',warmth:'medium',category:'outerwear'},{name:'夹克',warmth:'medium',category:'outerwear'}]}));
  expect(queue.snapshot()[0].suggestedName).toBe('牛仔夹克');
  queue.chooseSuggestion(id,'夹克');
  expect(queue.snapshot()[0]).toMatchObject({suggestedName:'夹克',draft:{name:'紫色夹克'}});
  queue.replace(id,photo('new.jpg'));
  await ready(queue);
  await queue.assist(id,'device',async()=>({...candidate('小白鞋'),category:'shoes'}));
  expect(queue.snapshot()[0].draft).toMatchObject({name:'小白鞋',category:'shoes',description:'自己写的'});
  queue.dispose();
});

it.each(['before','after','picked','manual'])('本机款式的自动名称跟随手改颜色，用户命名优先 · %s',async when=>{
  const save=vi.fn(async()=>saved('g'));
  const queue=new UploadTasks({ prepare:async()=>image(),save });
  const [id]=queue.add([photo()],'top');
  await ready(queue);
  if (when==='before') queue.edit(id,'color','浅蓝色');
  await queue.assist(id,'device',async()=>({...candidate('紫色牛仔夹克'),color:'紫色',
    suggestions:[{name:'牛仔夹克',warmth:'medium',category:'outerwear'},{name:'夹克',warmth:'medium',category:'outerwear'}]}));
  if (when==='picked') queue.chooseSuggestion(id,'夹克');
  if (when==='manual') queue.edit(id,'name','周末外套');
  if (when!=='before') queue.edit(id,'color','浅蓝色');
  const name = when==='picked'?'浅蓝色夹克':when==='manual'?'周末外套':'浅蓝色牛仔夹克';
  expect(await queue.saveSelected([id])).toBe(1);
  expect(save).toHaveBeenCalledWith(expect.objectContaining({name,color:'浅蓝色'}),expect.any(Blob),expect.any(String));
  queue.dispose();
});

describe('入库时的模型进度',()=>{
  it('在有效传输时延长等待，停止后白底和手填内容可以保存，迟到的状态和候选无效',async()=>{
    const white=image();
    const save=vi.fn(async()=>saved('ok'));
    const q=new UploadTasks({prepare:async()=>white,save});
    const [id]=q.add([photo()],'top');await ready(q);
    q.edit(id,'name','我的白衬衫');q.edit(id,'color','白色');
    const job=gate<RecognitionCandidate>();
    vi.useFakeTimers();
    try{
      let notify!:(n:number)=>void, signal!:AbortSignal;
      const task=q.assist(id,'device',async(_blob,s,report)=>{
        signal=s;notify=n=>report?.({phase:'loading',loaded:n,total:99,retry:0});
        return job.promise;
      });
      for(let i=1;i<=6;i++){await vi.advanceTimersByTimeAsync(20_000);notify(i);}
      expect(signal.aborted).toBe(false);
      expect(q.snapshot()[0].progress?.loaded).toBe(6);
      q.useManual(id);
      expect(signal.aborted).toBe(true);
      notify(7);job.resolve(candidate('旧结果'));await task;
      expect(q.snapshot()[0]).toMatchObject({status:'ready',manual:true,recognized:false,recognizing:false,
        progress:undefined,white,draft:{name:'我的白衬衫',color:'白色'}});
      expect(await q.saveSelected([id])).toBe(1);
      expect(save).toHaveBeenCalledWith(expect.objectContaining({name:'我的白衬衫'}),white.blob,expect.any(String));
    }finally{q.dispose();vi.useRealTimers();}
  });
});

describe('白底处理挂起时仍能继续整理衣橱',()=>{
  it('换图不会等待失去响应的旧任务，迟到的结果不回写',async()=>{
    const hung=gate<PreparedImage>(),old=image(),current=image();
    const prepare=vi.fn().mockReturnValueOnce(hung.promise).mockResolvedValue(current);
    const q=new UploadTasks({prepare,save:vi.fn()});
    const [id]=q.add([photo('旧照片.jpg'),photo('第二件.jpg')],'top');
    q.replace(id,photo('新照片.jpg'));
    await ready(q,2);
    expect(prepare).toHaveBeenCalledTimes(3);
    expect(prepare.mock.calls[0][1].aborted).toBe(true);
    hung.resolve(old);
    await Promise.resolve();
    expect(q.snapshot()[0].white).toBe(current);
    q.dispose();
  });
  it('按进度续期，卡住超过时限后只让这一件失败',async()=>{
    vi.useFakeTimers();
    const hung=gate<PreparedImage>();
    const prepare=vi.fn().mockReturnValueOnce(hung.promise).mockResolvedValue(image());
    const q=new UploadTasks({prepare,save:vi.fn()});
    try{
      q.add([photo('首张.jpg'),photo('下一张.jpg')],'top');
      await vi.advanceTimersByTimeAsync(80_000);
      const report=prepare.mock.calls[0][4];
      report({phase:'loading',loaded:6,total:12,retry:0});
      await vi.advanceTimersByTimeAsync(40_000);
      expect(q.snapshot()[0].status).toBe('processing');
      await vi.advanceTimersByTimeAsync(56_000);
      expect(q.snapshot()[0].status).toBe('failed');
      expect(q.snapshot()[0].imageError).toContain('白底处理超时');
      expect(q.snapshot()[1].status).toBe('ready');
      expect(prepare.mock.calls[0][1].aborted).toBe(true);
      report({phase:'loading',loaded:11,total:12,retry:0});
      expect(q.snapshot()[0].progress).toBeUndefined();
    }finally{q.dispose();vi.useRealTimers();}
  });
});
