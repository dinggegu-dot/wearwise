import { expect, test, type Page, type Locator } from '@playwright/test';
import { button, visit } from './decisions';
import { mockWeather } from './recommendation';

async function selectText(control:Locator, label:string) {
  const value=await control.locator('option').filter({hasText:label}).getAttribute('value');
  expect(value).toBeTruthy();
  await control.selectOption(value!);
}

export function seasonCases(pages:boolean) {
  const base=pages?'/wearwise':'';
  async function open(page:Page,path='') {
    await mockWeather(page);
    if (!pages) await page.addInitScript(()=>localStorage.setItem('wearwise-mode','demo'));
    await page.goto(base+'/'+path+(path && pages?'/':''));
  }

  test('本机素材齐备后刷新首页不再批量取图，仍可看到实穿统计',async({page})=>{
    const loads:string[]=[];
    page.on('request',r=>{
      if (r.resourceType()==='fetch' && r.url().includes('/demo/catalog/')) loads.push(r.url());
    });
    await open(page);
    await expect(page.locator('.wear-digest')).toContainText('记了 8 天');
    expect(new Set(loads).size).toBe(13);
    expect(loads).toHaveLength(13);
    await page.reload();
    await expect(page.locator('.wear-digest')).toContainText('记了 8 天');
    expect(loads).toHaveLength(13);
  });

  test('60 秒影片按需加载，能跳到四季并按 Esc 返回播放入口',async({page})=>{
    const videos:string[]=[];
    page.on('request',r=>{ if (r.url().includes('.mp4')) videos.push(r.url()); });
    await page.setViewportSize({width:320,height:700});
    await open(page);
    const play=button(page,'播放 60 秒演示');
    await expect(play).toBeVisible();
    expect(videos).toEqual([]);
    await play.click();
    const dialog=page.getByRole('dialog',{name:'一分钟看懂 WearWise'});
    const movie=dialog.locator('video');
    await expect(movie).toBeVisible();
    await expect.poll(()=>movie.evaluate((v:HTMLVideoElement)=>v.duration)).toBe(60);
    await expect.poll(()=>movie.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeGreaterThan(0);
    expect(await movie.evaluate((v:HTMLVideoElement)=>[v.videoWidth,v.videoHeight])).toEqual([1920,1080]);
    await movie.evaluate((v:HTMLVideoElement)=>{v.pause();v.currentTime=47;v.textTracks[0].mode='hidden';});
    await expect.poll(()=>movie.evaluate((v:HTMLVideoElement)=>v.readyState>=2 && !v.seeking && v.currentTime===47)).toBe(true);
    await expect.poll(()=>movie.evaluate((v:HTMLVideoElement)=>v.textTracks[0].cues?.length)).toBe(21);
    await dialog.getByText('文字版演示').click();
    await expect(dialog).toContainText('唤醒闲置');
    expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(play).toBeFocused();
  });

  test('四季男装八套逐件试搭。先只选一件，再固定整套进入实际推荐',async({page})=>{
    test.setTimeout(65000);
    const external:string[]=[];
    page.on('request',request=>{
      if (/ralphlauren|openrouter\.ai|\/study\//i.test(request.url())) external.push(request.url());
    });
    await page.setViewportSize({width:390,height:844});
    await open(page);
    await page.getByRole('link',{name:/翻阅四季衣志/}).click();
    const selected=page.getByRole('dialog');
    const seasons=page.getByRole('navigation',{name:'按季节看穿搭'}).getByRole('button');
    for(let n=0;n<4;n++) {
      await seasons.nth(n).click();
      const spreads=page.locator('.journal-spread');
      await expect(spreads).toHaveCount(2);
      for(let i=0;i<2;i++) {
        const spread=spreads.nth(i);
        await expect(spread.locator('.look-source a')).toHaveAttribute('href',/^https:\/\/www\.ralphlauren\.com\/.+\.pdf#page=\d+$/);
        await spread.getByRole('button').click();
        await expect(button(selected,'固定整套去推荐')).toBeEnabled();
        const ids=await selected.locator('select').evaluateAll(selects=>selects.map(s=>(s as HTMLSelectElement).value));
        expect(ids.length).toBe(n===1?3:4);
        expect(ids.every(Boolean)).toBe(true);
        expect(new Set(ids).size).toBe(ids.length);
        await selected.getByRole('button',{name:/^只固定/}).first().click();
        await expect(button(selected,'围绕这件搭配')).toBeEnabled();
        await expect(button(selected,'今天穿了这套')).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(selected).toHaveCount(0);
      }
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    }
    expect(external).toEqual([]);
    await seasons.nth(2).click();
    await button(page,'用我的衣橱搭配庄园来信').click();
    await button(selected,'固定整套去推荐').click();
    await expect(page.getByLabel('待应用的单品条件')).toContainText('固定 藏青色西装外套');
    await button(page,'生成穿搭').click();
    await expect(page.locator('.ww-result .ww-fixed')).toHaveCount(4);
    await expect(page.locator('.ww-day')).toHaveCount(0);
    await visit(page,'四季衣志');
    await button(page,'用我的衣橱搭配葡萄园晨光').click();
    await button(selected,'今天穿了这套').click();
    await expect(selected.getByRole('status')).toContainText('已记入今天的示例实穿');
    await selected.getByRole('link',{name:'查看穿着记录'}).click();
    await expect(page.locator('.ww-day strong')).toContainText('按这套穿了');
    await expect(page.locator('.ww-day')).toContainText('水洗牛仔夹克');
  });

  test('闲置会影响重搭。补记、改鞋、撤销、停用记忆和两个衣橱互相隔离',async({page})=>{
    test.setTimeout(60000);
    await open(page);
    const rotation=page.getByLabel('轮换方式',{exact:true});
    await rotation.selectOption('rediscover');
    await expect(page.getByText('已保存，下次生成时生效。')).toBeVisible();
    await button(page,'按此重搭').click();
    await expect(page.locator('.home-reason')).toContainText(/上次穿是 (36|45|52) 天前/);
    await visit(page,'我的衣橱');
    const filter=page.getByLabel('按穿着筛选');
    await filter.selectOption('idle');
    await expect(page.locator('.wardrobe-item')).toHaveCount(3);
    await button(page,'补记穿搭').click();
    const entry=page.getByRole('dialog');
    await button(entry,'昨天').click();
    await selectText(entry.locator('label').filter({hasText:/^上衣/}).locator('select'), '白色棉质衬衫');
    await selectText(entry.locator('label').filter({hasText:/^下装/}).locator('select'), '浅灰色直筒休闲裤');
    await selectText(entry.locator('label').filter({hasText:/^鞋履/}).locator('select'), '棕色系带德比鞋');
    await button(entry,'保存实穿').click();
    await expect(entry).toHaveCount(0);
    await expect(page.locator('.wardrobe-item')).toHaveCount(2);
    await visit(page,'我的偏好');
    await expect(page.locator('.ww-day')).toContainText('棕色系带德比鞋');
    await expect(rotation).toHaveValue('rediscover');
    await button(page,'修改实穿').click();
    await expect(entry.getByText(/已有记录/)).toBeVisible();
    await selectText(entry.locator('label').filter({hasText:/^鞋履/}).locator('select'), '低帮小白鞋');
    page.once('dialog',async d=>d.accept());
    await button(entry,'保存实穿').click();
    await expect(page.locator('.ww-day')).toContainText('低帮小白鞋');
    await expect(page.locator('.ww-day')).not.toContainText('德比鞋');
    await rotation.selectOption('off');
    await expect(page.getByText('已保存，下次生成时生效。')).toBeVisible();
    await page.reload();
    await expect(rotation).toHaveValue('off');
    await expect(page.locator('.wear-digest')).toContainText('记了 9 天');
    page.once('dialog',async d=>d.accept());
    await button(page,'撤销选定').click();
    await expect(page.locator('.wear-digest')).toContainText('记了 8 天');
    await button(page,'切换真实衣橱').click();
    await expect(page.locator('.ww-day')).toHaveCount(0);
    await expect(page.getByText('记下今天穿了什么')).toBeVisible();
    await visit(page,'四季衣志');
    await button(page,'用我的衣橱搭配葡萄园晨光').click();
    await expect(entry).toContainText('0 / 4');
    await expect(button(entry,'固定整套去推荐')).toBeDisabled();
    await page.keyboard.press('Escape');
    await visit(page,'我的衣橱');
    await expect(page.locator('.wardrobe-item')).toHaveCount(0);
  });
}
