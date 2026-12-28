import './globals.css';
import './decisions.css';
import './atelier.css';
import './journal.css';
import './opening.css';
import { ModeProvider } from '@/composition/mode-provider';
const pages = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages';

// 在首屏绘制前执行。只判断是否隐藏静态示例，不从浏览器取出衣物或穿着记录。
const chooseOpening = `try {
  if (localStorage.getItem('wearwise-mode') === 'real') document.documentElement.dataset.wwPrivate = '';
} catch { document.documentElement.dataset.wwPrivate = ''; }`;

export default function Layout({ children }: Readonly<{children: React.ReactNode}>) {
  return <html lang="zh-CN" suppressHydrationWarning={pages}>
    {pages && <head>
      <link rel="icon" href="data:,"/>
      <script dangerouslySetInnerHTML={{__html:chooseOpening}}/>
    </head>}
    <body><ModeProvider>{children}</ModeProvider></body>
  </html>;
}
