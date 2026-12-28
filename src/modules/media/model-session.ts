import type { ModelProgress, ReportProgress } from './model-download';

type Load<T> = (signal: AbortSignal, notify: ReportProgress) => Promise<T>;
interface Flight<T> {
  controller: AbortController;
  listeners: Set<ReportProgress>;
  progress?: ModelProgress;
  promise: Promise<T>;
}

// 弹窗、批量任务和换图共用一个初始化过程。最后一个使用者离开时才取消下载。
// 新请求可以立即开始，旧请求即使已经在初始化推理引擎，也不能替换新会话。
export function sharedModel<T extends object>(load: Load<T>, release: (value: T) => Promise<void>) {
  let ready: T | undefined;
  let loading: Flight<T> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const users = new WeakMap<T,number>();
  function begin(prepare: Load<T>) {
    const controller = new AbortController();
    const listeners = new Set<ReportProgress>();
    const job: Flight<T> = {
      controller, listeners,
      promise: Promise.resolve().then(() => {
        controller.signal.throwIfAborted();
        return prepare(controller.signal, progress => {
          job.progress = progress;
          listeners.forEach(fn => fn(progress));
        });
      }).then(value => {
        if (loading === job) ready = value;
        else void release(value).catch(() => {});
        return value;
      }).finally(() => { if (loading === job) loading = undefined; })
    };
    return job;
  }
  async function get(signal?: AbortSignal, onProgress?: ReportProgress, prepare = load): Promise<T> {
    signal?.throwIfAborted();
    if (ready) return ready;
    const job = loading ??= begin(prepare);
    return new Promise<T>((resolve, reject) => {
      const notify: ReportProgress = progress => onProgress?.(progress);
      const cleanup = () => {
        job.listeners.delete(notify);
        signal?.removeEventListener('abort', cancel);
      };
      const cancel = () => {
        cleanup();
        if (!job.listeners.size && loading === job) {
          loading = undefined;
          job.controller.abort();
        }
        reject(signal?.reason);
      };
      job.listeners.add(notify);
      signal?.addEventListener('abort', cancel, { once: true });
      job.promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
      if (job.progress) notify(job.progress);
    });
  }
  async function clear(value = ready) {
    if (!value || ready !== value) return;
    ready = undefined;
    clearTimeout(timer);
    // 正在运行的 ONNX 推理不能强制释放。先停止复用，最后一个调用结束后再回收。
    if (!users.has(value)) await release(value);
  }
  async function run<R>(signal: AbortSignal | undefined, notify: ReportProgress | undefined,
    operation: (value:T) => Promise<R>, prepare = load) {
    const value = await get(signal, notify, prepare);
    signal?.throwIfAborted();
    if (ready !== value) throw new Error('模型会话已失效，请重试。');
    clearTimeout(timer);
    users.set(value, (users.get(value) ?? 0) + 1);
    const retire = () => { void clear(value).catch(() => {}); };
    signal?.addEventListener('abort', retire, { once:true });
    try {
      const output = await operation(value);
      signal?.throwIfAborted();
      return output;
    } finally {
      signal?.removeEventListener('abort', retire);
      const count = (users.get(value) ?? 1) - 1;
      if (count) users.set(value, count);
      else {
        users.delete(value);
        if (ready !== value) void release(value).catch(() => {});
        else timer = setTimeout(retire, 60_000);
      }
    }
  }
  return { get, clear, run };
}
