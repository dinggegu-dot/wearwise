import { expect, test, type Page, type Locator } from '@playwright/test';
import { mockWeather } from './recommendation';

export const button = (page: Page | Locator, name:string) => page.getByRole('button',{ name,exact:true });
export const visit = (page:Page,name:string) =>
  page.getByRole('navigation',{name:'主导航'}).getByRole('link',{name,exact:true}).click();
export async function capture(page:Page,name:string) {
  const width = page.viewportSize()!.width;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map(img => img.decode().catch(() => undefined)));
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1)
      .map(a => a.finished.catch(() => undefined)));
  });
  const layout = await page.evaluate(() => ({ scroll:document.documentElement.scrollWidth, viewport:window.innerWidth }));
  expect(layout.scroll).toBeLessThanOrEqual(layout.viewport);
  await page.screenshot({path:test.info().outputPath(name+'-'+width+'.png'),animations:'disabled'});
}

async function firstScreen(locator: Locator, page:Page, name:string) {
  await expect(locator).toBeVisible();
  const rect = await locator.boundingBox();
  expect(rect).toBeTruthy();
  const bottom = Math.round(rect!.y + rect!.height);
  console.log(name + ' bottom ' + bottom + ' at ' + page.viewportSize()!.width + 'px');
  expect(bottom).toBeLessThanOrEqual(page.viewportSize()!.height);
}

export function demoScenarios(pages:boolean) {
  for (const size of [{ width:1440,height:900 },{ width:390,height:844 },{width:320,height:700}]) {
    test('免 Key 双入口、可回看、选定跨轮恢复与首屏 ' + size.width,async ({page}) => {
      const outbound:string[] = [], node:number[] = [], errors:string[] = [];
      await mockWeather(page);
      page.on('pageerror',e => errors.push(e.message));
      await page.route('https://openrouter.ai/**',r => {outbound.push(r.request().method());return r.abort();});
      page.on('response',r => { if(r.url().endsWith('/api/recommendation')) node.push(r.status()); });
      await page.setViewportSize(size);
      if (!pages) await page.addInitScript(() => localStorage.setItem('wearwise-mode','demo'));
      if (size.width===320) await page.emulateMedia({reducedMotion:'reduce'});
      await page.goto(pages?'/wearwise/':'/');
      await expect(page.getByText(/示例天气 · 深圳/)).toBeVisible();
      await expect(page.getByText('当天真实天气')).toHaveCount(0);
      await firstScreen(button(page,'就穿这套'),page,'choose');
      await firstScreen(button(page,'换一套'),page,'swap');
      await capture(page,'home');
      await button(page,'调整要求').click();
      await page.getByLabel('今天怎么穿').fill('上班，要汇报。今天不想穿小白鞋');
      await button(page,'固定或排除单品').click();
      const dialog = page.getByRole('dialog');
      await button(dialog,'固定白色棉质衬衫').click();
      await capture(page,'selector');
      await button(dialog,'完成选择').click();
      await button(page,'按新要求搭配').click();
      await expect(page.locator('.ww-fixed')).toHaveText('已固定');
      await expect(button(page,'换掉低帮小白鞋')).toHaveCount(0);
      const pieces = () => page.locator('.outfit-garment-info strong').allTextContents().then(t => t.sort().join('/'));
      const ids = [await pieces()];
      for (let i=2; i<=3; i++) {
        await button(page,'换一套').click();
        await expect(button(page,'回看 '+i+' 套')).toBeEnabled();
        ids.push(await pieces());
      }
      expect(new Set(ids).size).toBe(3);
      await button(page,'回看 3 套').click();
      await button(dialog,'上一套').click();
      await button(dialog,'就穿这套').click();
      await expect(page.locator('.ww-day strong')).toContainText('已选定');
      await button(page,'按这套穿了').click();
      await expect(page.locator('.ww-day strong')).toContainText('按这套穿了');
      await visit(page,'我的衣橱');
      const card = page.locator('.wardrobe-item').filter({hasText:'白色棉质衬衫'});
      await expect(card).toHaveCount(1);
      await capture(page,'wardrobe');
      await button(card,'用这件搭').click();
      await expect(page.getByLabel('待应用的单品条件')).toContainText('固定 白色棉质衬衫');
      await expect(page.getByText('还没有穿搭推荐')).toBeVisible();
      await page.getByLabel('本次穿搭要求').fill('上班，不穿小白鞋');
      await firstScreen(button(page,'生成穿搭'),page,'generate');
      await capture(page,'draft');
      await button(page,'生成穿搭').click();
      await expect(page.getByRole('heading',{name:'当前穿搭'})).toBeVisible();
      await expect(page.locator('.outfit-garment-info strong').first()).toHaveText('白色棉质衬衫');
      await expect(button(page,'换掉低帮小白鞋')).toHaveCount(0);
      await capture(page,'outfit');
      await page.reload();
      await expect(page.getByText('今天 · 按这套穿了')).toBeVisible();
      await visit(page,'我的偏好');
      await expect(page.getByRole('region',{name:'穿着记录'}).getByText('今天 · 按这套穿了')).toBeVisible();
      await button(page,'换了一件').click();
      await page.getByLabel('实际穿了').selectOption({index:1});
      await button(page,'保存更换').click();
      await expect(page.locator('.ww-day strong')).toContainText('换了一件');
      await button(page,'没穿这套').click();
      await expect(page.locator('.ww-day strong')).toContainText('没穿这套');
      page.once('dialog',d=>d.accept());
      await button(page,'撤销选定').click();
      await expect(page.locator('.ww-day')).toHaveCount(0);
      expect(outbound).toEqual([]);
      expect(errors).toEqual([]);
      expect(node).toEqual(pages ? [] : [200,200,200,200]);
    });
  }
}
