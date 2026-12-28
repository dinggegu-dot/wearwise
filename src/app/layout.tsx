import './globals.css';
import './decisions.css';
import './atelier.css';
import './journal.css';
import { ModeProvider } from '@/composition/mode-provider';
import type { Metadata } from 'next';
export const metadata: Metadata = {
  title:'WearWise · 从实穿记录到今日搭配',
  description:'拍照建立本机衣橱，按穿着频率、闲置时间和天气推荐。用十二件男装体验四季八套造型，试搭后再记录真正穿过的衣服。'
};
export default function Layout({ children }: Readonly<{children: React.ReactNode}>) { return <html lang="zh-CN"><body><ModeProvider>{children}</ModeProvider></body></html>; }
