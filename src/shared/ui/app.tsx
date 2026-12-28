import { HomePage } from '@/modules/home/ui/home-page';
import { RecommendationsPage } from '@/modules/recommendation/ui/recommendations-page';
import { WardrobePage } from '@/modules/wardrobe/ui/wardrobe-page';
import { InspirationPage } from '@/modules/inspiration/ui/inspiration-page';
import { PreferencesPage } from '@/modules/preferences/ui/preferences-page';
import Link from 'next/link';
import { Shirt } from 'lucide-react';

const links = [
  { href: '/', title: '首页', page: 'home' },
  { href: '/wardrobe', title: '我的衣橱', page: 'wardrobe' },
  { href: '/recommendations', title: '穿搭推荐', page: 'recommendations' },
  { href: '/inspiration', title: '穿搭灵感', page: 'inspiration' },
  { href: '/preferences', title: '我的偏好', page: 'preferences' },
] as const;
type Page = (typeof links)[number]['page'];
function Header({page}:{page:Page}) {
  return <header className="ww-header">
    <Link href="/" className="ww-brand"><Shirt size={23} strokeWidth={1.6}/><span>wearwise<span>.</span></span></Link>
    <nav aria-label="主导航">{links.map(link =>
      <Link key={link.href} aria-current={page === link.page ? 'page' : undefined} href={link.href}>{link.title}</Link>
    )}</nav>
    <Link className="ww-record-link" href="/preferences#wear-journal">穿着记录</Link>
  </header>;
}
function Footer() {
  return <footer className="ww-footer"><span>wearwise.</span><Link href="/preferences#local-backup">本机数据与备份</Link></footer>;
}
function AppShell({page, children}:{page:Page;children:React.ReactNode}) { return <><Header page={page}/><main className="main">{children}</main><Footer/></>; }
export function App({ page }: { page: Page }) {
  if (page === 'home') return <AppShell page={page}><HomePage/></AppShell>;
  if (page === 'wardrobe') return <AppShell page={page}><WardrobePage/></AppShell>;
  if (page === 'recommendations') return <AppShell page={page}><RecommendationsPage/></AppShell>;
  if (page === 'inspiration') return <AppShell page={page}><InspirationPage/></AppShell>;
  return <AppShell page={page}><PreferencesPage/></AppShell>;
}
