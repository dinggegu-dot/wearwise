import { App } from '@/shared/ui/app';
import { pageMetadata } from './page-metadata';

export const metadata = pageMetadata('','WearWise · 从实穿记录到今日搭配','拍照建立本机衣橱，按穿着频率、闲置时间和天气推荐。用十二件男装体验四季八套造型，试搭后再记录真正穿过的衣服。');
export default function Page() { return <App page="home" />; }
