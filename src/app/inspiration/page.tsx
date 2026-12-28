import { InspirationPage } from '@/modules/inspiration/ui/inspiration-page';
import { App } from '@/shared/ui/app';
import { pageMetadata } from '../page-metadata';

export const metadata = pageMetadata('inspiration','穿搭灵感 · WearWise','保存喜欢的穿搭，提取参考色调，核对风格和搭配特点后带入下一次推荐。');
export default function Page() { return <App page="inspiration"><InspirationPage/></App>; }
