import './globals.css';
import './decisions.css';
import './atelier.css';
import './journal.css';
import { ModeProvider } from '@/composition/mode-provider';
export default function Layout({ children }: Readonly<{children: React.ReactNode}>) { return <html lang="zh-CN"><body><ModeProvider>{children}</ModeProvider></body></html>; }
