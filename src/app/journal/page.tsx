import { JournalPage } from '@/modules/demo/journal';
import { App } from '@/shared/ui/app';
import { pageMetadata } from '../page-metadata';

export const metadata = pageMetadata('journal','四季衣志 · WearWise 男装','十二件男装，春夏秋冬各两套。对照 Ralph Lauren 原刊，逐件换成自己的衣物，固定一件或整套带入推荐。');
export default function Page() { return <App page="journal"><JournalPage/></App>; }
