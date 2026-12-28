'use client';

import { useId, useRef, useState } from 'react';
import { ArrowDownLeft, ChevronDown, History } from 'lucide-react';
import type { outfitsFromHistory } from '@/modules/wear-log';

type Outfits = ReturnType<typeof outfitsFromHistory>;
export type HistoryPick = {
  key:string;
  date:string;
  prior:string[];
  priorAnchor:string;
};

export function HistoryPicker({outfits,pick,disabled,choose,undo}:{
  outfits:Outfits;
  pick?:HistoryPick;
  disabled:boolean;
  choose:(outfit:Outfits[number])=>void;
  undo:()=>void;
}) {
  const button=useRef<HTMLButtonElement>(null);
  const id=useId();
  const [open,setOpen]=useState(false);
  if (!outfits.length && !pick) return null;
  function close() {
    setOpen(false);
    button.current?.focus({preventScroll:true});
    button.current?.scrollIntoView({block:'nearest',behavior:'instant'});
  }
  return <div className="fit-history">
    <button ref={button} type="button" disabled={disabled} className="fit-history-toggle"
      aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
      <History size={16} aria-hidden/>从实穿记录带入
      <span aria-hidden>{outfits.length} 条 <ChevronDown size={15}/></span>
    </button>
    <div id={id} hidden={!open} className="fit-history-choices">
      <p>从最近 30 条记录里选一套。这里只列出品类相符、单品都可用的搭配。</p>
      {outfits.map(row=><button type="button" key={row.key} disabled={disabled}
        aria-pressed={row.key===pick?.key} onClick={()=>{choose(row);close();}}>
        <time dateTime={row.date}>{row.date}</time>
        <span>{row.garments.map(g=>g.name).join(' · ')}</span>
        <ArrowDownLeft size={16} aria-hidden/>
      </button>)}
    </div>
    {pick && <div className="fit-history-source">
      <span role="status">已带入 {pick.date} 的实穿</span>
      <button type="button" className="ww-link" disabled={disabled} onClick={()=>{close();undo();}}>撤回带入</button>
    </div>}
  </div>;
}
