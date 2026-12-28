import { WardrobePage } from '@/modules/wardrobe/ui/wardrobe-page';
import { App } from '@/shared/ui/app';
import { pageMetadata } from '../page-metadata';

export const metadata = pageMetadata('wardrobe','我的衣橱 · WearWise','拍照去背景、识别单品并手动校正，查看近 30 天常穿和闲置衣物。真实衣橱保存在当前浏览器。');
export default function Page() { return <App page="wardrobe"><WardrobePage/></App>; }
