export interface ModelAsset {
  url: string;
  size: number;
  sha256: string;
}
export interface ModelProgress {
  phase: 'loading' | 'resuming' | 'checking' | 'initializing';
  loaded: number;
  total: number;
  retry: number;
}
export type ReportProgress = (state: ModelProgress) => void;
export class ModelDownloadError extends Error {}

const idleMs = 25_000;
const maxRetries = 2;
// 等短暂断网恢复时仍可换图或关闭弹窗，不让重连次数在同一瞬间全部用完。
function reconnect(signal: AbortSignal, retry: number) {
  return new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, retry === 1 ? 800 : 2400);
    signal.addEventListener('abort', cancel, { once:true });
    if (signal.aborted) cancel();
  });
}

const invalidFile = () => new ModelDownloadError('模型文件不完整或与当前版本不符，请刷新后重试。');

// 进度按解压后的字节数计算。Pages 可对完整响应使用 gzip，Content-Length 不等于权重大小。
// 只有当前任务保留部分数据。重试按已收到的原始字节续传，不保存任何衣物或照片。
export async function downloadWeights(asset: ModelAsset, signal: AbortSignal, report: ReportProgress) {
  signal.throwIfAborted();
  const bytes = new Uint8Array(asset.size);
  let loaded = 0;
  let lastUpdate = -Infinity;
  for (let retry = 0; ; retry++) {
    signal.throwIfAborted();
    const notify = (phase: ModelProgress['phase']) => report({ phase, loaded, total: asset.size, retry });
    const hadPrefix = loaded > 0;
    const attempt = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => attempt.abort(), idleMs);
    };
    notify(retry ? 'resuming' : 'loading');
    if (retry) await reconnect(signal, retry);
    arm();
    try {
      const response = await fetch(asset.url, {
        signal: AbortSignal.any([signal, attempt.signal]),
        credentials: 'omit', mode: 'same-origin', redirect: 'error',
        cache: retry ? 'no-store' : 'force-cache',
        headers: loaded ? { Range: 'bytes=' + loaded + '-' } : undefined
      });
      if (response.status === 206) {
        const expected = 'bytes ' + loaded + '-' + (asset.size - 1) + '/' + asset.size;
        if (!loaded || response.headers.get('Content-Range') !== expected) throw invalidFile();
      } else if (response.status === 200) {
        // 部分静态服务器忽略 Range，须从头写入，绝不能拼接两份开头。
        loaded = 0;
      } else if (response.status === 416 && hadPrefix && retry < maxRetries) {
        loaded = 0;
        continue;
      } else if (response.status >= 500 || response.status === 408) {
        throw new Error('模型服务暂时不可用');
      } else {
        throw new ModelDownloadError('本站暂时无法提供模型，请稍后再试。');
      }
      if (!response.body) throw invalidFile();
      const reader = response.body.getReader();
      notify('loading');
      while (true) {
        const part = await reader.read();
        signal.throwIfAborted();
        if (part.done) break;
        if (!part.value.byteLength) continue;
        arm();
        if (loaded + part.value.byteLength > asset.size) throw invalidFile();
        bytes.set(part.value, loaded);
        loaded += part.value.byteLength;
        if (performance.now() - lastUpdate >= 140) {
          notify('loading'); lastUpdate = performance.now();
        }
      }
      if (loaded !== asset.size) throw new Error('下载中断');
      clearTimeout(timeout);
      notify('checking');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      signal.throwIfAborted();
      if (Array.from(hash, v => v.toString(16).padStart(2, '0')).join('') !== asset.sha256) {
        // 浏览器中可能留有旧版权重。绕过缓存完整重取一次。
        if (retry >= maxRetries || (retry > 0 && !hadPrefix)) throw invalidFile();
        loaded = 0;
        continue;
      }
      notify('initializing');
      return bytes;
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ModelDownloadError) throw error;
      if (retry >= maxRetries) throw new ModelDownloadError('模型下载中断，请检查网络后重试。');
      if (loaded === asset.size) loaded = 0;
    } finally {
      clearTimeout(timeout);
      attempt.abort();
    }
  }
}
