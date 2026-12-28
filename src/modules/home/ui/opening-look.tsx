'use client';

import { Shirt } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { OpeningPhotos } from '../opening';
import { JournalCover } from '@/modules/demo/journal-cover';

// 封面小图和三件单品随 HTML 到达。天气、日期和记录在本机数据就绪后再显示。
export function OpeningLook({ photos }: { photos: OpeningPhotos }) {
  const {left,right,pieces} = photos;
  return <>
    <div className="ww-home ww-opening" style={{
      '--opening-left': 'url('+left+')', '--opening-right': 'url('+right+')'
    } as CSSProperties}>
      <JournalCover/>
      <section aria-label="男装示例" className="ww-today">
        <div className="ww-home-title">
          <div>
            <span className="ww-kicker"><Shirt size={14}/>男装示例</span>
            <h1>今日穿搭<i>.</i></h1>
          </div>
        </div>
        <div className="ww-look">
          <div className="ww-canvas">
            <div className="ww-canvas-top"><span>示例衣橱 / 3 件</span><span>示例搭配</span></div>
            <div className="outfit-flatlay">
              <div className="outfit-flatlay-stage" data-quick-look data-outfit-type="separates" data-has-outerwear="false">
                {pieces.map(({name, category, src}, i) => (
                  <div key={category} className={'outfit-flatlay-item slot-' + category} style={{zIndex: pieces.length - i}}>
                    <figure className="outfit-item">
                      <div className="outfit-img-frame">
                        <img src={src} alt={name} width={320} height={320}/>
                      </div>
                    </figure>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="ww-look-details">
            <div className="ww-detail-heading"><h2>搭配清单</h2></div>
            <p className="opening-pieces">{pieces.map(piece => piece.name).join(' · ')}</p>
            <p className="opening-note">根据穿着记录，给常穿款搭一件久没穿的衣服。</p>
          </div>
        </div>
      </section>
    </div>
    <p className="ww-private-loading" role="status">正在读取本机衣橱…</p>
  </>;
}
