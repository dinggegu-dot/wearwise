import type { Metadata } from 'next';

const site = 'https://dinggegu-dot.github.io/wearwise/';
const cover = site+'demo/four-seasons.jpg';

// 公开分享只使用固定的产品示例，页面内容和使用者衣物不会进入分享卡片。
export function pageMetadata(path:string,title:string,description:string):Metadata {
  if (process.env.NEXT_PUBLIC_RUNTIME_TARGET!=='pages') return {title,description};
  const url=site+(path ? path+'/' : '');
  return {
    title,description,
    alternates:{canonical:url},
    openGraph:{title,description,url,siteName:'WearWise',locale:'zh_CN',type:'website',
      images:[{url:cover,width:1920,height:1080,alt:'WearWise 四季男装衣橱'}]},
    twitter:{card:'summary_large_image',title,description,images:[cover]}
  };
}
