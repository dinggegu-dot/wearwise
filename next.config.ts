import type { NextConfig } from 'next';

const pages = process.env.PAGES_EXPORT === '1';
const config: NextConfig = {
  poweredByHeader: false,
  env: { NEXT_PUBLIC_RUNTIME_TARGET: pages ? 'pages' : 'node' },
  devIndicators: false,
  outputFileTracingRoot: process.cwd(),
  ...(pages ? {
    output: 'export',
    basePath: '/wearwise',
    trailingSlash: true,
    // 静态站首屏无需再等一次跨网的样式请求。
    experimental: { inlineCss: true }
  } : {})
};

export default config;
