import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadWeights, ModelDownloadError, type ModelProgress } from '@/modules/media/model-download';
import { sharedModel } from '@/modules/media/model-session';

function deferred<T>() {
  let resolve!:(value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

const text = 'warm ivory shirt';
const data = new TextEncoder().encode(text);
const hash = async () => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), x =>
  x.toString(16).padStart(2, '0')).join('');
const url = '/models/test.onnx';
const read = async (log: ModelProgress[] = [], signal = new AbortController().signal) =>
  downloadWeights({url, size:data.length, sha256:await hash()},signal,s=>log.push(s));
const partial = (offset:number, body = text.slice(offset)) => new Response(body, {
  status:206, headers:{'Content-Range': 'bytes '+offset+'-'+(text.length-1)+'/'+text.length}
});

afterEach(()=>{ vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('本机权重加载',()=>{
  it('以实际字节续传，分段重连不重复前缀，也不使用压缩响应长度计算总量',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(text.slice(0,4),{headers:{'Content-Length':'3'}}))
      .mockResolvedValueOnce(partial(4,text.slice(4,11))).mockResolvedValueOnce(partial(11));
    vi.stubGlobal('fetch',fetcher);
    const log:ModelProgress[]=[];
    expect(await read(log)).toEqual(data);
    expect(fetcher.mock.calls.map(([u,options])=>[u,options.headers?.Range])).toEqual([
      [url,undefined],[url,'bytes=4-'],[url,'bytes=11-']
    ]);
    expect(log.filter(s=>s.phase==='resuming').map(s=>s.loaded)).toEqual([4,11]);
    expect(log.every(s=>s.total===text.length&&s.loaded<=s.total)).toBe(true);
    expect(log.at(-1)).toMatchObject({phase:'initializing',loaded:text.length});
    for(const [,request] of fetcher.mock.calls) {
      expect(request).toMatchObject({mode:'same-origin',credentials:'omit',redirect:'error'});
      expect(request.body).toBeUndefined();
    }
  });
  it('服务器忽略 Range 时从零重读，已损坏的缓存也只完整重取一次',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(text.slice(0,4))).mockResolvedValueOnce(new Response(text))
      .mockResolvedValueOnce(new Response('X'+text.slice(1))).mockResolvedValueOnce(new Response(text));
    vi.stubGlobal('fetch',fetcher);
    const log:ModelProgress[]=[];
    expect(await read(log)).toEqual(data);
    expect(log.some(s=>s.retry===1&&s.phase==='loading'&&s.loaded===0)).toBe(true);
    expect(await read()).toEqual(data);
    expect(fetcher.mock.calls[3][1]).toMatchObject({cache:'no-store',headers:undefined});
  });
  it('错位片段、超长响应和校验不符都不能进入推理',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(text.slice(0,3))).mockResolvedValueOnce(partial(2))
      .mockResolvedValueOnce(new Response(text+'x')).mockResolvedValueOnce(new Response('X'+text.slice(1)))
      .mockResolvedValueOnce(new Response('X'+text.slice(1)));
    vi.stubGlobal('fetch',fetcher);
    for(let i=0;i<3;i++){
      const log:ModelProgress[]=[];
      await expect(read(log)).rejects.toThrow(ModelDownloadError);
      expect(log.some(s=>s.phase==='initializing')).toBe(false);
    }
    expect(fetcher).toHaveBeenCalledTimes(5);
  });
  it('没有进展才超时，最多重连两次。非临时错误立即停止',async()=>{
    vi.useFakeTimers();
    const fetcher=vi.fn(async(_url:string,init:RequestInit)=>new Promise<Response>((_,reject)=>{
      init.signal!.addEventListener('abort',()=>reject(init.signal!.reason),{once:true});
    }));
    vi.stubGlobal('fetch',fetcher);
    const promise=downloadWeights({url,size:data.length,sha256:'invalid'},new AbortController().signal,()=>{});
    const check=expect(promise).rejects.toThrow('模型下载中断');
    await vi.advanceTimersByTimeAsync(78_300);
    await check;
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
    fetcher.mockResolvedValueOnce(new Response(null,{status:404}));
    await expect(read()).rejects.toThrow('暂时无法提供模型');
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('下载持续超过 95 秒时，只要仍在传输就不会断开',async()=>{
    vi.useFakeTimers();
    let send!:ReadableStreamDefaultController<Uint8Array>;
    const stream=new ReadableStream<Uint8Array>({start(controller){send=controller;}});
    const mock=vi.fn(async(_url:string,init:RequestInit)=>{
      init.signal!.addEventListener('abort',()=>{if(send.desiredSize)send.error(init.signal!.reason);});
      return new Response(stream);
    });
    vi.stubGlobal('fetch',mock);
    const weights=downloadWeights({url,size:data.length,sha256:await hash()},new AbortController().signal,()=>{});
    for(let i=0;i<data.length;i+=2){
      await vi.advanceTimersByTimeAsync(16_000);
      send.enqueue(data.slice(i,i+2));
    }
    send.close();
    expect(await weights).toEqual(data);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('短暂停网不会立刻耗尽重试。重连等待也可取消',async()=>{
    const digest=await hash();
    vi.useFakeTimers();
    const fetcher=vi.fn().mockResolvedValueOnce(new Response(text.slice(0,5))).mockResolvedValueOnce(partial(5,text.slice(5,8)));
    vi.stubGlobal('fetch',fetcher);
    const controller=new AbortController();
    const pending=downloadWeights({url,size:data.length,sha256:digest},controller.signal,()=>{});
    const check=expect(pending).rejects.toMatchObject({name:'AbortError'});
    await vi.advanceTimersByTimeAsync(500);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(400);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[1][1].headers.Range).toBe('bytes=5-');
    controller.abort();await check;
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(['416','变更的前缀'])('续传遇到 %s 时放弃旧前缀，完整重下并验证',async reason=>{
    const fetcher=vi.fn().mockResolvedValueOnce(new Response('YYYY'))
      .mockResolvedValueOnce(reason==='416'?new Response(null,{status:416}):partial(4))
      .mockResolvedValueOnce(new Response(text));
    vi.stubGlobal('fetch',fetcher);
    expect(await read()).toEqual(data);
    expect(fetcher.mock.calls.map(c=>c[1].headers?.Range)).toEqual([undefined,'bytes=4-',undefined]);
  });
  it('取消会中止请求，不再自动重试',async()=>{
    const controller=new AbortController();
    const mock=vi.fn(async()=>{
      controller.abort();
      return new Response(text);
    });
    vi.stubGlobal('fetch',mock);
    await expect(read([],controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
describe('只共享本机会话，不共享图片',()=>{
  const mark:ModelProgress={loaded:3,total:9,retry:0,phase:'loading'};
  it('多人等同一个模型时，单个取消不影响另一个。最后释放只执行一次',async()=>{
    const start=deferred<{id:number}>();
    const release=vi.fn(async()=>{});
    let loadSignal!:AbortSignal;
    const prepare=vi.fn(async(s:AbortSignal,report:(m:ModelProgress)=>void)=>{
      loadSignal=s;report(mark);return start.promise;
    });
    const resource=sharedModel(prepare,release);
    const a=new AbortController(),log=vi.fn();
    const first=resource.get(a.signal);
    await Promise.resolve();
    const second=resource.get(undefined,log);
    a.abort();
    await expect(first).rejects.toMatchObject({name:'AbortError'});
    expect(log).toHaveBeenCalledWith(mark);
    expect(loadSignal.aborted).toBe(false);
    start.resolve({id:1});
    const value=await second;
    expect(await resource.get()).toBe(value);
    expect(prepare).toHaveBeenCalledTimes(1);
    await resource.clear({id:2});expect(release).not.toHaveBeenCalled();
    await resource.clear(value);await resource.clear(value);
    expect(release).toHaveBeenCalledTimes(1);
  });
  it('最后一个等待者取消时停止，迟到的旧初始化自行释放且不能覆盖新会话',async()=>{
    const held=deferred<{id:number}>();
    const release=vi.fn(async()=>{});
    const old=new AbortController();
    let signal!:AbortSignal;
    const resource=sharedModel(vi.fn().mockImplementationOnce(async(s:AbortSignal)=>{signal=s;return held.promise;})
      .mockResolvedValueOnce({id:2}),release);
    const pending=resource.get(old.signal);
    await Promise.resolve();old.abort();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
    expect(signal.aborted).toBe(true);
    const active=await resource.get();
    held.resolve({id:1});
    await vi.waitFor(()=>expect(release).toHaveBeenCalledWith({id:1}));
    expect(await resource.get()).toBe(active);
    expect(active).toEqual({id:2});
  });
  it('取消正在执行的推理时立即隔离会话，原任务退出后再释放。新会话在空闲后释放',async()=>{
    vi.useFakeTimers();
    const release=vi.fn(async()=>{});
    const resource=sharedModel(vi.fn().mockResolvedValueOnce({id:1}).mockResolvedValueOnce({id:2}),release);
    const old=new AbortController(),job=deferred<string>(),started=deferred<boolean>();
    const running=resource.run(old.signal,undefined,async ()=>{started.resolve(true);return job.promise;});
    await started.promise;
    old.abort();
    expect(release).not.toHaveBeenCalled();
    const fresh=await resource.run(undefined,undefined,async v=>v);
    expect(fresh).toEqual({id:2});
    job.resolve('迟到');
    await expect(running).rejects.toMatchObject({name:'AbortError'});
    expect(release).toHaveBeenCalledWith({id:1});
    await vi.advanceTimersByTimeAsync(60000);
    expect(release).toHaveBeenCalledWith({id:2});
  });
  it('失败的加载不会污染下一次手动重试',async()=>{
    const prepare=vi.fn().mockRejectedValueOnce(new Error('失败')).mockResolvedValueOnce({id:3});
    const resource=sharedModel(prepare,vi.fn());
    await expect(resource.get()).rejects.toThrow('失败');
    expect(await resource.get()).toEqual({id:3});
  });
});
