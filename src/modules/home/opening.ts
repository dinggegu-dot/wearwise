import { campaign, DEMO_CATALOG, OPENING_OUTFIT } from '@/modules/demo';
import type { HomeState, OutfitResult } from '@/modules/session/schema';
import type { Garment } from '@/modules/wardrobe';

// 只把两幅封面与三张单品传到客户端，避免将整份构建清单放入首页。
export function openingPhotos(images:Record<string,string>) {
  const get = (path:string) => {
    if (!images[path]) throw new Error('缺少首屏图片 ' + path);
    return images[path];
  };
  return {
    left:get('refs/'+campaign['spring-1']+'.jpg'),
    right:get('refs/'+campaign['autumn-1']+'.jpg'),
    pieces:OPENING_OUTFIT.map(slug=>{
      const {name, category, assetPath} = DEMO_CATALOG.find(item=>item.slug===slug)!;
      return {name, category, src:get(assetPath)};
    })
  };
}
export type OpeningPhotos = ReturnType<typeof openingPhotos>;

// 只在初始示例从本机解码时使用。换搭会重开一轮，结果数又变为 1，不能据此判断是初始搭配。
export function openingPreviews(photos:OpeningPhotos, state:HomeState | undefined,
  current:OutfitResult | undefined, candidates:Garment[]) {
  const previews = new Map<string,string>();
  if (state?.revision !== 1 || !current || state.currentResultId !== current.id) return previews;
  for (const snapshot of current.snapshots) {
    const item = candidates.find(g => g.id === snapshot.id && g.imageId === snapshot.imageId);
    if (item?.sourceType !== 'demo' || item.revision !== 1 || item.updatedAt !== current.createdAt) continue;
    const piece = photos.pieces.find(p => p.name === item.name && p.category === item.category);
    if (piece) previews.set(item.imageId, piece.src);
  }
  return previews;
}
