import { WardrobeReady } from '@/composition/mode-provider';
import Link from 'next/link';
import { BookOpen } from 'lucide-react';
import { Film } from './film';

const links = [
  { href: '/', title: '首页', page: 'home' },
  { href: '/wardrobe', title: '我的衣橱', page: 'wardrobe' },
  { href: '/recommendations', title: '穿搭推荐', page: 'recommendations' },
  { href: '/journal', title: '四季衣志', page: 'journal' },
  { href: '/inspiration', title: '穿搭灵感', page: 'inspiration' },
  { href: '/preferences', title: '我的偏好', page: 'preferences' },
] as const;
const shortName = { home:'首页', wardrobe:'衣橱', recommendations:'推荐', journal:'衣志', inspiration:'灵感', preferences:'偏好' };
type Page = (typeof links)[number]['page'];
function Header({page}:{page:Page}) {
  return <header className="ww-header">
    <Link prefetch={false} href="/" className="ww-brand"><span>WearWise</span></Link>
    <nav aria-label="主导航">{links.map(link =>
      <Link prefetch={false} key={link.href} aria-current={page === link.page ? 'page' : undefined} href={link.href} aria-label={link.title}>
        <span>{link.title}</span><span className="ww-short-name">{shortName[link.page]}</span>
      </Link>
    )}</nav>
    <div className="ww-tools">
      <Film/>
      <Link prefetch={false} className="ww-record-link" href="/preferences#wear-journal" aria-label="穿着记录"><BookOpen size={16} strokeWidth={1.4}/><span>穿着记录</span></Link>
    </div>
  </header>;
}
function Footer() {
  return <footer className="ww-footer"><span>WearWise</span><Link prefetch={false} href="/preferences#local-backup">本机数据与备份</Link></footer>;
}
export function App({ page, opening, children }: { page: Page; opening?: React.ReactNode; children: React.ReactNode }) {
  return <>
    <Header page={page}/>
    <main className="main">
      {page === 'journal' ? children : <WardrobeReady opening={opening}>{children}</WardrobeReady>}
    </main>
    <Footer/>
  </>;
}
