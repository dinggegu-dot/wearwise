// 使用隔离的正式 Chrome。只测空缓存的公开示例，不打开用户配置、录屏或下载识别模型。
import { chromium } from '@playwright/test';

const slow = process.argv.includes('--slow');
const home = process.argv.includes('--live')
  ? 'https://dinggegu-dot.github.io/wearwise/'
  : 'http://127.0.0.1:3100/wearwise/';

function observe() {
  const marks = window.homeMarks = {cls:0};
  const mark = (key, ok) => {
    if (ok && !marks[key]) marks[key] = Math.round(performance.now());
  };
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) marks.lcp = Math.round(entry.startTime);
  }).observe({type:'largest-contentful-paint',buffered:true});
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) marks.cls += entry.value;
  }).observe({type:'layout-shift',buffered:true});
  const visible = element => {
    const rect = element.getBoundingClientRect();
    return rect.height > 5 && rect.top < innerHeight && rect.bottom > 0 && Number(getComputedStyle(element).opacity) > .1;
  };
  const loaded = image => visible(image) && image.complete && image.naturalWidth > 0;
  function check() {
    const cover = [...document.querySelectorAll('.journal-cover img')].filter(visible);
    const preview = [...document.querySelectorAll('[data-quick-look] img')];
    const photos = [...document.querySelectorAll('.ww-home .ww-canvas .outfit-flatlay-stage img')];
    const resolved = photos.length >= 3 && photos.every(img=>loaded(img) && img.classList.contains('outfit-img-loaded'));
    mark('cover', cover.length && cover.every(loaded));
    mark('look', resolved || (preview.length === 3 && preview.every(loaded)));
    mark('swap', [...document.querySelectorAll('.ww-home button')].some(b=>b.textContent==='换一套' && !b.disabled));
    mark('ready', resolved && marks.swap && marks.cover);
    if (!marks.ready) requestAnimationFrame(check);
  }
  requestAnimationFrame(check);
}

async function measure(browser) {
  const context = await browser.newContext({
    viewport:{width:390,height:844}, deviceScaleFactor:1, locale:'zh-CN', timezoneId:'Asia/Shanghai', serviceWorkers:'block'
  });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
    if (slow) await cdp.send('Network.emulateNetworkConditions',{
      offline:false, latency:150, downloadThroughput:1.6e6/8, uploadThroughput:750000/8, connectionType:'cellular4g'
    });
    await page.addInitScript(observe);
    const response = await page.goto(home,{waitUntil:'commit',timeout:60000});
    if (!response?.ok()) throw new Error('首页请求失败 ' + response?.status());
    await page.waitForFunction(()=>window.homeMarks.ready,undefined,{timeout:40000});
    // 给最后一批图片和浏览器绘制事件留出同样的统计窗口。
    await page.waitForTimeout(900);
    return await page.evaluate(()=>{
      const nav = performance.getEntriesByType('navigation')[0];
      const requests = performance.getEntriesByType('resource').filter(r=>/^https?:/.test(r.name));
      const bytes = requests.reduce((n,r)=>n+r.transferSize,nav.transferSize);
      return {ttfb:Math.round(nav.responseStart), ...window.homeMarks, bytes, requests:requests.length+1};
    });
  } finally { await context.close(); }
}

const browser = await chromium.launch({channel:'chrome',headless:true});
try {
  console.log('Chrome',browser.version(),home,slow?'1.6 Mbps / 150 ms':'不限速','进程',process.pid);
  const samples = [];
  for (let i=0; i<3; i++) samples.push(await measure(browser));
  const median = Object.fromEntries(Object.keys(samples[0]).map(key=>
    [key,samples.map(row=>row[key]).sort((a,b)=>a-b)[1]]
  ));
  console.table({...samples,median});
} finally { await browser.close(); }
