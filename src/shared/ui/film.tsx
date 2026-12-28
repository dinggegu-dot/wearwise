'use client';

import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { Sheet } from './sheet';

const base = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages' ? '/wearwise/demo/' : '/demo/';

export function Film() {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <>
    <a className="ww-film" href={base+'wearwise-60s.mp4'} aria-label="播放 60 秒演示"
      role={mounted ? 'button' : undefined} aria-haspopup={mounted ? 'dialog' : undefined}
      onKeyDown={event => {
        if (event.key !== ' ') return;
        event.preventDefault();
        if (!event.repeat) setOpen(true);
      }}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        setOpen(true);
      }}>
      <Play size={14} strokeWidth={1.6}/>60 秒演示
    </a>
    {open && <Sheet title="一分钟看懂 WearWise" close={() => setOpen(false)}>
      <video className="ww-film-player" aria-label="男装衣橱演示，含中文字幕" controls playsInline autoPlay muted
        src={base+'wearwise-60s.mp4'} poster={base+'four-seasons.jpg'}>
        <track kind="descriptions" src={base+'wearwise-60s.zh.vtt'} srcLang="zh" label="中文画面说明"/>
      </video>
      <details className="ww-transcript">
        <summary>文字版演示</summary>
        <p>拍下一件衬衫，确认白底图和本机识别出的类别、颜色，修正后存入衣橱。演示使用示例照片模拟取景。</p>
        <p>回到最初的 12 件示例男装。补记穿过的搭配，在首页查看近 30 天的常穿和闲置单品。选择「唤醒闲置」再重搭，让许久没穿的衣服搭上常穿款。确认实际穿过后，再把这套记下来。</p>
        <p>在四季衣志里看八套男装。挑一套，逐件对照自己的衣橱，固定一件或整套带入推荐。</p>
      </details>
    </Sheet>}
  </>;
}
