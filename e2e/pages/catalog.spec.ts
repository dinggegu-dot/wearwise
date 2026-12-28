import { test,expect } from '@playwright/test';
import { join } from 'node:path';
import { editorial,holdout } from '../../tests/fixtures/men-catalog';

// 只在显式提供目录时运行。禁止生成包含原片的 trace 或报告附件。
const sets = [
  { set:'留出', dir:process.env.WEARWISE_HOLDOUT_DIR, files:holdout, prefix:'' },
  { set:'开发', dir:process.env.WEARWISE_CATALOG_DIR, files:editorial, prefix:'polo-' }
];
test.use({trace:'off',screenshot:'off',video:'off'});
for (const {set,dir,files,prefix} of sets) {
  if (!dir) continue;
  test(`男装目录 · ${set}集 · 真实白底、本机图文与拒识`,async ({page})=>{
    test.setTimeout(300000);
    const outgoing:string[]=[];
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      // Next 静态导航会对六个页面发无正文的 HEAD 预取请求。
      const request=r.request();
      if (!['GET','HEAD'].includes(request.method()) || request.postDataBuffer() || u.origin!=='http://127.0.0.1:3100') {
        outgoing.push(request.method()+' '+u.origin);
        return r.abort();
      }
      return r.continue();
    });
    await page.goto('/wearwise/wardrobe/');
    await page.getByRole('button',{name:'＋ 添加衣物'}).click();
    for (const [id,expected] of Object.entries(files)) {
      await test.step(id,async ()=>{
        await page.getByLabel('衣物照片（可选）').setInputFiles(join(dir,prefix+id+'.jpg'));
        await page.getByRole('button',{name:'本机识别',exact:true}).click({timeout:90000});
        const area=page.locator('.upload-panel');
        if (expected==='reject') {
          await expect(area.getByRole('alert')).toContainText('无法可靠地辨认单件衣物',{timeout:60000});
        } else {
          await expect(area.getByRole('status').filter({hasText:'本机图文识别完成'})).toBeVisible({timeout:60000});
          await expect(page.locator('.fields-grid select').first(),id).toHaveValue(expected);
          console.log(id,expected,await page.getByLabel('名称',{exact:true}).inputValue());
        }
      });
    }
    expect(outgoing).toEqual([]);
  });
}
