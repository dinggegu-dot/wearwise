'use client';

import { useEffect, useState } from 'react';

// 仅本机可选的对照素材。公开页面不加载第三方图片，也不尝试探测本地服务。
export function useLocalStudy() {
  const [enabled,setEnabled] = useState(false);
  useEffect(() => {
    setEnabled(location.hostname==='127.0.0.1' && !!document.querySelector('meta[name="wearwise-study"]'));
  },[]);
  return enabled;
}

export const studyPieces = [
  ['22-blazer','海军蓝西装'], ['05-knit','麻花针织衫'], ['15-faded','水洗牛仔裤'],
  ['21-ankle','棕色短靴'], ['13-cardigan','翻领开衫'], ['27-quilted','蓝色绗缝夹克']
] as const;

export const studyUrl = (id:string) => '/wearwise/study/'+id+'.jpg';
