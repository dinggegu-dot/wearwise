'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SharedWeatherProvider } from '@/modules/weather/ui/shared-weather';
import { createContext, useContext, useEffect, useState } from 'react';
import { createServices, type Mode } from '@/composition';
import {
  clearByokConfig,
  DEFAULT_BYOK_MODEL,
  getByokConfig,
  saveByokConfig,
  subscribeByok
} from '@/shared/infrastructure/byok-openrouter';

interface ModeContextValue { mode: Mode; setLocked(value: boolean): void }
const ModeContext = createContext<ModeContextValue | null>(null);
export function useMode() { const value = useContext(ModeContext); if (!value) throw new Error('模式尚未选择'); return value; }

const IS_STATIC_PAGES = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages';

export function ModeProvider({children}:{children:React.ReactNode}) {
  const [mode,setMode] = useState<Mode | null>(null);
  const [loading,setLoading] = useState(true);
  const [working,setWorking] = useState(false);
  const [locked,setLocked] = useState(false);
  const [generation,setGeneration] = useState(0);
  const [error,setError] = useState('');

  // 静态在线体验版（GitHub Pages）的可选 BYOK OpenRouter 设置弹窗状态
  const pathname = usePathname();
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
      const services = createServices('demo');
      services.demo.seed().then(() => setMode('demo')).catch(() => { setMode('real'); setError('示例衣橱准备失败，请重试。'); }).finally(() => { services.dispose(); setLoading(false); });
    } else { setMode('real'); setLoading(false); }
  }, []);

  if (loading) return <p role="status">正在准备衣橱…</p>;
  if (!mode) return null;
  return (
    <ModeContext.Provider value={{mode,setLocked}}>
      <div className="mode-bar">
        <span>{mode === 'demo' ? '示例模式 · 示例数据' : '真实衣橱 · 仅本浏览器保存'}</span>
        <button disabled={working || locked} onClick={() => void choose(mode === 'real' ? 'demo' : 'real')}>
          {mode === 'real' ? '切换示例模式' : '切换真实衣橱'}
        </button>
        {mode === 'demo' && (
          <button disabled={working || locked} onClick={() => { if (window.confirm('确定重置示例衣橱吗？示例数据将恢复初始状态。')) void choose('demo',true); }}>
            重置示例
          </button>
        )}
        {IS_STATIC_PAGES && (
          <>
            <button type="button" className="mode-bar-engine" onClick={openByok}>
              {byokActive ? 'AI 引擎：OpenRouter 云端' : 'AI 引擎：免 Key 本地引擎'}
            </button>
            <a className="mode-bar-link" href="/wearwise/demo/wearwise.mp4" target="_blank" rel="noopener noreferrer">
              ▶ 4 分钟实机视频
            </a>
          </>
        )}
        {error && <span role="alert">{error}</span>}
      </div>

      {IS_STATIC_PAGES && mode === 'demo' && (
        <nav className="essence-tour-bar" aria-label="核心功能体验导览">
          <span className="essence-tour-title">项目精髓直达</span>
          <Link href="/wardrobe" className={pathname?.startsWith('/wardrobe') ? 'essence-step active' : 'essence-step'}>
            <b>01</b> 12 件实拍衣橱与原照白底抠图
          </Link>
          <Link href="/recommendations" className={pathname?.startsWith('/recommendations') ? 'essence-step active' : 'essence-step'}>
            <b>02</b> 4 项条件开关与单件冻结替换
          </Link>
          <Link href="/inspiration" className={pathname?.startsWith('/inspiration') ? 'essence-step active' : 'essence-step'}>
            <b>03</b> 穿搭参考图拆解与偏好提取
          </Link>
          <Link href="/preferences" className={pathname?.startsWith('/preferences') ? 'essence-step active' : 'essence-step'}>
            <b>04</b> 三源长期审美记忆状态机
          </Link>
        </nav>
      )}

      {IS_STATIC_PAGES && byokOpen && (
        <div className="byok-backdrop" role="presentation" onClick={e => { if (e.target === e.currentTarget) setByokOpen(false); }}>
          <section className="byok-dialog" role="dialog" aria-modal="true" aria-label="在线版 AI 引擎设置">
            <div className="byok-dialog-head">
              <h2>在线版 AI 引擎设置</h2>
              <button type="button" aria-label="关闭设置" onClick={() => setByokOpen(false)}>关闭</button>
            </div>
            <p className="byok-desc">
              默认已启用 <strong>免 Key 本地智能搭配引擎</strong>（零费用、离线可用，完整支持天气、场景、风格、单件替换与三源记忆）。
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

      <div key={`${mode}-${generation}`}>
        <SharedWeatherProvider mode={mode}>{children}</SharedWeatherProvider>
      </div>
    </ModeContext.Provider>
  );
}
