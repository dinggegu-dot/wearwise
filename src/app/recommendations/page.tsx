import { RecommendationsPage } from '@/modules/recommendation/ui/recommendations-page';
import { App } from '@/shared/ui/app';
import { pageMetadata } from '../page-metadata';

export const metadata = pageMetadata('recommendations','穿搭推荐 · WearWise','从已有衣物中按天气、场景和实穿记录筛选搭配。固定喜欢的一件，或让久未穿过的外套重新派上用场。');
export default function Page() { return <App page="recommendations"><RecommendationsPage/></App>; }
