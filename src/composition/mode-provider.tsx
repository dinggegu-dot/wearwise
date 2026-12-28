'use client';
import type { RecommendationEngine } from '@/modules/recommendation/ai-client';
import { Settings2 } from 'lucide-react';
import { SharedWeatherProvider } from '@/modules/weather/ui/shared-weather';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { createServices, type Mode } from '@/composition';
import {
  clearByokConfig,
  DEFAULT_BYOK_MODEL,
  getByokConfig,
  saveByokConfig,
  subscribeByok
} from '@/shared/infrastructure/byok-openrouter';

export type Engine = RecommendationEngine;
interface ModeContextValue { mode: Mode; engine: Engine; backgroundOnline:boolean; recognitionOnline:boolean; setLocked(value: boolean): void }
const ModeContext = createContext<ModeContextValue | null>(null);
export function useMode() { const value = useContext(ModeContext); if (!value) throw new Error('模式尚未选择'); return value; }

const IS_STATIC_PAGES = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages';

// 衣志本身可以独立阅读。只有试搭和写入操作依赖已准备好的衣橱。
export function useReadyMode() { return useContext(ModeContext)?.mode; }

// 头部和演示入口可先使用。挂载会访问数据库的页面前，必须确定模式并完成初始化。
export function WardrobeReady({children, opening}:{children:React.ReactNode; opening?:React.ReactNode}) {
  const mode = useContext(ModeContext);
  if (mode) return children;
  return opening ?? <p role="status">正在打开本机衣橱…</p>;
}

export function ModeProvider({children}:{children:React.ReactNode}) {
  const startup = useRef<Promise<void> | null>(null);
  const [mode,setMode] = useState<Mode | null>(null);
  const [working,setWorking] = useState(false);
  const [locked,setLocked] = useState(false);
  const [generation,setGeneration] = useState(0);
  const [error,setError] = useState('');

  // 静态在线体验版（GitHub Pages）的可选 BYOK OpenRouter 设置弹窗状态
  const [backgroundOnline,setBackgroundOnline] = useState(false);
  const [recognitionOnline,setRecognitionOnline] = useState(false);
  const [nodeEngine, setNodeEngine] = useState<Engine>('unknown');
  useEffect(() => {
    if (IS_STATIC_PAGES) return;
    const controller = new AbortController();
    fetch('/api/capabilities',{signal:controller.signal,cache:'no-store'}).then(r => r.ok ? r.json() : null).then(data => {
      if (controller.signal.aborted || !data) return;
      setBackgroundOnline(data.background?.available === true);
      setRecognitionOnline(data.recognition?.available === true);
      if (['local','cloud'].includes(data.recommendation?.engine))
        setNodeEngine(data.recommendation.engine);
    }).catch(() => undefined);
    return () => controller.abort();
  },[]);
  const [byokActive, setByokActive] = useState(false);
  const [byokOpen, setByokOpen] = useState(false);
  const [byokKey, setByokKey] = useState('');
  const [byokModel, setByokModel] = useState(DEFAULT_BYOK_MODEL);

  useEffect(() => {
    if (!IS_STATIC_PAGES) return;
    const sync = () => {
      const cfg = getByokConfig();
      setByokActive(Boolean(cfg));
      setByokModel(cfg?.model ?? DEFAULT_BYOK_MODEL);
    };
    sync();
    return subscribeByok(sync);
  }, []);

  const openByok = () => {
    const cfg = getByokConfig();
    setByokKey(cfg?.apiKey ?? '');
    setByokModel(cfg?.model ?? DEFAULT_BYOK_MODEL);
    setByokOpen(true);
  };

  const handleSaveByok = (event: React.FormEvent) => {
    event.preventDefault();
    saveByokConfig(byokKey, byokModel);
    setByokOpen(false);
  };

  const handleClearByok = () => {
    clearByokConfig();
    setByokKey('');
    setByokModel(DEFAULT_BYOK_MODEL);
    setByokOpen(false);
  };

  const choose = async (next: Mode, reset = false) => {
    if (working || locked) return;
    setWorking(true); setError('');
    try {
      if (next === 'demo') {
        const services = createServices('demo');
        try {
          await services.demo.seed(reset);
          if (reset && typeof BroadcastChannel !== 'undefined') { const channel = new BroadcastChannel('wearwise-demo'); channel.postMessage('wardrobeChanged'); channel.close(); }
        } finally { services.dispose(); }
      }
      try { localStorage.setItem('wearwise-mode',next); } catch { setError('模式偏好无法保存，重新打开时需要再次选择。'); }
      if (IS_STATIC_PAGES && next === 'demo') delete document.documentElement.dataset.wwPrivate;
      setMode(next); setGeneration(value => value + 1);
    } catch { setError('示例衣橱准备失败，请重试。'); }
    finally { setWorking(false); }
  };

  useEffect(() => {
    let stored: string | null = null;
    try { stored = localStorage.getItem('wearwise-mode'); } catch { /* 使用默认模式 */ }
    // GitHub Pages 在线体验版默认首访自动进入示例衣橱，打开即玩；本机完整服务保持默认进入真实衣橱。
    const initial: Mode = stored === 'demo' ? 'demo' : stored === 'real' ? 'real' : (IS_STATIC_PAGES ? 'demo' : 'real');
    if (initial === 'demo') {
      // 严格模式可能重复挂载 effect。只启动一次初始化，已卸载的订阅不再回写页面。
      let active=true;
      if (!startup.current) {
        const services = createServices('demo');
        startup.current=services.demo.seed().finally(()=>services.dispose());
      }
      void startup.current.then(()=>{
        if (active) setMode('demo');
      }).catch(()=>{
        // 演示失败时保持只读，不能在演示者未选择的情况下显示个人衣橱。
        if (active) setError('示例衣橱准备失败，请重试。');
      });
      return ()=>{ active=false; };
    }
    setMode('real');
  }, []);

  const engine = IS_STATIC_PAGES ? byokActive ? 'byok' : 'device' : nodeEngine;
  return (
    <ModeContext.Provider value={mode && {mode,engine,backgroundOnline,recognitionOnline,setLocked}}>
      <div className="ww-mode"><div>
        {!mode && !error && <span className="ww-privacy" role="status">正在打开本机衣橱…</span>}
        {!mode && error && <>
          <span role="alert">{error}</span>
          <button disabled={working} onClick={() => void choose('demo')}>重试示例</button>
          <button disabled={working} onClick={() => void choose('real')}>打开真实衣橱</button>
        </>}
        {mode && <>
          <span className="ww-privacy">{mode === 'demo' ? '示例模式 · 示例数据' : '真实衣橱 · 仅本浏览器保存'}</span>
          <button disabled={working || locked} onClick={() => void choose(mode === 'real' ? 'demo' : 'real')}>
            {mode === 'real' ? '切换示例模式' : '切换真实衣橱'}
          </button>
          {mode === 'demo' && (
            <button disabled={working || locked} onClick={() => { if (window.confirm('确定重置示例衣橱吗？示例数据将恢复初始状态。')) void choose('demo',true); }}>
              重置示例
            </button>
          )}
          {IS_STATIC_PAGES ? <button type="button" className="ww-engine" onClick={openByok}
            aria-label={byokActive ? 'AI 引擎：OpenRouter 云端' : 'AI 引擎：免 Key 本地引擎'}>
            <Settings2 size={15}/>{byokActive ? '云端' : '本地'}<span>推荐</span>
          </button> : nodeEngine !== 'unknown' && <span className="ww-engine">{nodeEngine === 'local' ? '本机推荐' : '云端推荐'}</span>}
          {error && <span role="alert">{error}</span>}
        </>}
      </div></div>

      {IS_STATIC_PAGES && byokOpen && (
        <div className="byok-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget) setByokOpen(false); }}>
          <section className="byok-dialog" role="dialog" aria-modal="true" aria-label="在线版 AI 引擎设置">
            <div className="byok-dialog-head">
              <h2>在线版 AI 引擎设置</h2>
              <button type="button" aria-label="关闭设置" onClick={() => setByokOpen(false)}>关闭</button>
            </div>
            <p className="byok-desc">
              默认使用<strong>免 Key 本地推荐</strong>。搭配在浏览器里计算，实时天气和首次下载抠图模型需要网络。
              如需在静态网页直接体验多模态云端大模型，可填入你自己的 OpenRouter API Key。
            </p>
            <form className="byok-form" onSubmit={handleSaveByok}>
              <label>
                OpenRouter API Key（可选，留空即使用免 Key 本地引擎）
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="sk-or-v1-..."
                  value={byokKey}
                  onChange={e => setByokKey(e.target.value)}
                />
              </label>
              <label>
                模型标识
                <input
                  type="text"
                  value={byokModel}
                  onChange={e => setByokModel(e.target.value)}
                />
              </label>
              <p className="byok-privacy">
                安全说明：Key 仅暂存在当前标签页的 sessionStorage 中（关闭标签页自动清除），请求由浏览器直连 OpenRouter，不经由任何第三方服务器。
              </p>
              <div className="byok-actions">
                {byokActive && <button type="button" onClick={handleClearByok}>切回免 Key 本地引擎</button>}
                <button type="button" onClick={() => setByokOpen(false)}>取消</button>
                <button type="submit" className="byok-primary">保存设置</button>
              </div>
            </form>
          </section>
        </div>
      )}

      <div key={generation}>
        <SharedWeatherProvider mode={mode ?? (IS_STATIC_PAGES ? 'demo' : 'real')} paused={!mode}>{children}</SharedWeatherProvider>
      </div>
    </ModeContext.Provider>
  );
}
