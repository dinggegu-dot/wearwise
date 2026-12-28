import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HomePage } from '@/modules/home/ui/home-page';
import { openingPhotos } from '@/modules/home/opening';
import { OpeningLook } from '@/modules/home/ui/opening-look';
import { App } from '@/shared/ui/app';
import { pageMetadata } from './page-metadata';

export const metadata = pageMetadata('','WearWise · 从实穿记录到今日搭配','拍照建立本机衣橱，按穿着频率、闲置时间和天气推荐。用十二件男装体验四季八套造型，试搭后再记录真正穿过的衣服。');
export default async function Page() {
  const photos = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages'
    ? openingPhotos(JSON.parse(await readFile(join(process.cwd(), 'opening-images.json'), 'utf8')))
    : undefined;
  return <App page="home" opening={photos && <OpeningLook photos={photos}/>}>
    <HomePage photos={photos}/>
  </App>;
}
