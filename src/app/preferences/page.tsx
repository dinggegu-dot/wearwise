import { PreferencesPage } from '@/modules/preferences/ui/preferences-page';
import { App } from '@/shared/ui/app';
import { pageMetadata } from '../page-metadata';

export const metadata = pageMetadata('preferences','偏好与穿着记录 · WearWise','补记、修改或撤销实穿，查看单品穿着频率，管理偏好和本机备份。');
export default function Page() { return <App page="preferences"><PreferencesPage/></App>; }
