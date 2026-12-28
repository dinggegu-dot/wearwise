import { expect, test, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';

const home = '/wearwise/';
const garmentSelector = '.ww-home .ww-canvas .outfit-flatlay-stage img';

async function checkOutfit(page:Page) {
  const garments = page.locator(garmentSelector);
  await expect(garments).toHaveCount(3);
  await expect.poll(() => garments.evaluateAll(images => images.every(image =>
    image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
  ))).toBe(true);
  for (const image of await garments.all()) await expect(image).toBeInViewport({ratio:0.95});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test.describe('静态入口', () => {
  test.use({javaScriptEnabled:false});

  test('不执行脚本仍能看到三件男装，并有直接可用的演示和衣志链接', async ({page}) => {
    const doc = await page.goto(home);
    expect(doc?.ok()).toBe(true);
    expect(gzipSync(await doc!.body()).length).toBeLessThan(115 * 1024);
    await expect(page.getByRole('link',{name:'播放 60 秒演示'})).toHaveAttribute('href',home+'demo/wearwise-60s.mp4');
    await expect(page.locator('.journal-cover')).toHaveAttribute('href',home+'journal/');
    await expect(page.getByRole('heading',{name:/今日穿搭/})).toBeVisible();
    const images = page.locator('[data-quick-look] img');
    expect(await images.evaluateAll(els=>els.map(img=>img.getAttribute('alt'))))
      .toEqual(['白色棉质衬衫','浅灰色直筒休闲裤','低帮小白鞋']);
    expect(await images.evaluateAll(els=>els.every(img=>img.getAttribute('src')?.startsWith('data:image/webp;')))).toBe(true);
    for (const [width,height] of [[390,844],[820,820],[1280,720],[1366,768],[1440,900]]) {
      await page.setViewportSize({width,height});
      await checkOutfit(page);
      const left = await page.locator('.cover-left').boundingBox();
      const right = await page.locator('.cover-right').boundingBox();
      if (width > 760) {
        expect(right!.y).toBeCloseTo(left!.y,0);
        expect(right!.x).toBeGreaterThan(width / 2);
        expect(right!.height).toBeCloseTo(left!.height,0);
      } else expect(right).toBeNull();
    }
    await page.locator('.journal-cover').click();
    await expect(page.locator('.journal-spread')).toHaveCount(2);
    await expect(page.locator('[data-look="spring-1"]')).toBeVisible();
    await expect(page.locator('[data-look="spring-2"]')).toBeVisible();
    await expect(page.getByRole('button',{name:/用我的衣橱搭配/}).first()).toBeDisabled();
  });
});

test('入库图片尚未返回时即可播放，示例就绪不会关掉已打开的演示', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const urls:string[] = [];
  page.on('request',request => urls.push(request.url()));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {release=resolve;});
  await page.route('**/demo/catalog/wardrobe/*.jpg', async route => {
    await waiting;
    await route.continue();
  });
  try {
    await page.goto(home,{waitUntil:'domcontentloaded'});
    await expect.poll(()=>urls.filter(url=>url.includes('catalog/wardrobe/')).length).toBeGreaterThan(0);
    await checkOutfit(page);
    await expect(page.getByRole('button',{name:'就穿这套'})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'换一套'})).toHaveCount(0);
    expect(urls.some(url=>/\.(mp4|onnx|wasm)(\?|$)|16_look_business/.test(url))).toBe(false);
    await page.getByRole('button',{name:'播放 60 秒演示'}).click();
    await expect(page.getByRole('dialog').locator('video')).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByText('12 件衣物')).toBeVisible();
  await expect(page.getByRole('dialog').locator('video')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'播放 60 秒演示'})).toBeFocused();
  await expect(page.getByRole('button',{name:'换一套'})).toBeEnabled();
  await expect(page.locator('[data-quick-look]')).toHaveCount(0);
  await checkOutfit(page);
});

test('真实衣橱回访时即使应用脚本被阻断也不闪现示例', async ({page}) => {
  await page.addInitScript(()=>localStorage.setItem('wearwise-mode','real'));
  const loads:string[] = [];
  page.on('request',request => { if (request.url().includes('catalog/wardrobe/')) loads.push(request.url()); });
  await page.route('**/_next/**/*.js',route => route.abort());
  await page.goto(home);
  await expect(page.locator('[data-quick-look]')).toHaveCount(1);
  await expect(page.locator('.ww-opening')).toBeHidden();
  await expect(page.locator('.ww-private-loading')).toBeVisible();
  await page.unroute('**/_next/**/*.js');
  await page.reload();
  await expect(page.getByText('真实衣橱 · 仅本浏览器保存')).toBeVisible();
  await expect(page.getByText('你的衣橱还是空的')).toBeVisible();
  expect(loads).toEqual([]);
  expect(await page.evaluate(async ()=>(await indexedDB.databases()).map(db=>db.name))).not.toContain('wearwise-demo-v1');
});

test('打开衣志无需等入库，数据就绪后保留读者选择的季节', async ({page}) => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {release=resolve;});
  await page.route('**/demo/catalog/wardrobe/*.jpg', async route => {
    if (route.request().resourceType() === 'fetch') await waiting;
    await route.continue();
  });
  const fit = page.getByRole('button',{name:'用我的衣橱搭配庄园来信'});
  try {
    await page.goto(home+'journal/');
    await expect(page.getByRole('button',{name:'播放 60 秒演示'})).toBeVisible();
    await page.locator('.season-nav button').filter({hasText:'秋'}).click();
    await expect(fit).toBeDisabled();
    await expect(page.locator('.journal-spread')).toHaveCount(2);
  } finally {
    release();
  }
  await expect(fit).toBeEnabled();
  await expect(page.locator('[data-look="autumn-2"]')).toBeVisible();
});

test('示例事务失败保持只读，重试成功前不自动进入真实衣橱', async ({page}) => {
  await page.addInitScript(()=>{
    const add = IDBObjectStore.prototype.add;
    let fail = true;
    IDBObjectStore.prototype.add = function(value,key) {
      if (this.name==='garments' && fail) {
        fail=false;
        throw new DOMException('test quota','QuotaExceededError');
      }
      return add.call(this,value,key);
    };
  });
  await page.goto(home);
  await expect(page.locator('.ww-mode').getByRole('alert')).toContainText('示例衣橱准备失败');
  await expect(page.locator('.ww-opening')).toBeVisible();
  await expect(page.getByRole('button',{name:'就穿这套'})).toHaveCount(0);
  expect(await page.evaluate(async ()=>(await indexedDB.databases()).map(db=>db.name))).not.toContain('wearwise-real-v1');
  await page.getByRole('button',{name:'重试示例'}).click();
  await expect(page.getByText('12 件衣物')).toBeVisible();
  await expect(page.getByRole('button',{name:'换一套'})).toBeEnabled();
  await expect(page.locator('.ww-mode').getByRole('alert')).toHaveCount(0);
});

test('在脚本到达前聚焦演示，随后空格可直接播放', async ({page}) => {
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {release=resolve;});
  await page.route('**/_next/**/*.js', async route => {
    await waiting;
    await route.continue();
  });
  try {
    await page.goto(home,{waitUntil:'commit'});
    await page.getByRole('link',{name:'播放 60 秒演示'}).focus();
  } finally {
    release();
  }
  await expect(page.getByRole('button',{name:'播放 60 秒演示'})).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.getByRole('dialog').locator('video')).toBeVisible();
});
