import type { ModelProgress } from '@/modules/media/model-download';

export function ModelProgressView({progress,stage}:{progress:ModelProgress; stage:'白底'|'识别'}) {
  const {loaded, total, phase, retry} = progress;
  const name = stage + '模型';
  const status = phase==='checking' ? '正在校验' + name
    : phase==='initializing' ? stage==='白底' ? '正在启动模型，提取衣物轮廓' : '正在启动模型，比对衣物图文'
    : phase==='resuming' ? (loaded ? '正在续传' : '正在重新连接') + name
    : '正在加载' + name;
  const mb = (n:number) => (n / 1_000_000).toFixed(1);
  return <div className="ww-model-progress">
    <div><span role="status">{status}{retry && phase==='loading' ? ' · 已重连' : ''}</span>
      <span>{mb(loaded)} / {mb(total)} MB</span></div>
    <progress aria-label={name+'加载进度'} max={total} value={loaded}/>
  </div>;
}
