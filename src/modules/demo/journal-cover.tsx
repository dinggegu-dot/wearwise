'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { campaign, demoAssetUrl } from './index';
import { studyUrl, useLocalStudy } from './local-study';

export function JournalCover({compact=false}:{compact?:boolean}) {
  const study = useLocalStudy();
  const format = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages' ? '.webp' : '.jpg';
  const cover = (id:string) => study ? studyUrl(id) : demoAssetUrl('refs/'+campaign[id]+format);
  return <Link href="/journal" prefetch={false} className={'journal-cover'+(compact?' is-compact':'')} aria-label="翻阅四季衣志，查看八套男装">
    <img className="cover-left" src={cover('spring-1')} alt="" data-study={study} fetchPriority="high"/>
    <div className="cover-title">
      <span className="small-caps">The Seasonal Edit</span>
      <strong>四季衣志</strong>
      <span className="cover-deck">十二件男装，八套四季搭配</span>
      <span className="cover-link">翻阅本期 <ArrowRight size={16} strokeWidth={1.4}/></span>
    </div>
    <picture>
      {/* 窄屏只展示左图。复用已取到的资源，避免下载隐藏照片或留下永远等不到的解码。 */}
      <source media="(max-width:760px)" srcSet={cover('spring-1')}/>
      <img className="cover-right" src={cover('autumn-1')} alt="" data-study={study}/>
    </picture>
  </Link>;
}
