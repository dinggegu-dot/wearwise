# WearWise 四季男装验收记录

2026 年 12 月 28 日 · [任务 #47](https://github.com/dinggegu-dot/wearwise/issues/47) · [用户场景与取舍](FOUR-SEASONS.md) · [部署记录](https://github.com/dinggegu-dot/wearwise/actions/workflows/pages.yml)

首次打开[公开版](https://dinggegu-dot.github.io/wearwise/)时，示例衣橱中有 12 件男装。切换到「唤醒闲置」并按此重搭，可看到本次选中的衣物上次穿在多久以前。可以先试搭、改鞋，再记录真正穿过的一套。以下统计从新建的独立示例库开始，日期相对北京时间当天计算。已有示例库会保留用户改动。

## 从入口核对

| 操作 | 应看到的结果与证据 |
| --- | --- |
| 在首页查看近 30 天统计，到衣橱按闲置筛选 | 11 个虚构实穿日中，近 30 天有 8 天。可搭的闲置衣物有 3 件。[首页](../handoffs/four-seasons/home-1440.jpg) · [衣橱](../handoffs/four-seasons/wardrobe-1440.jpg) |
| 补记昨天穿了白衬衫、浅灰裤和棕色德比鞋 | 9 天，闲置减为 2 件。修改为小白鞋能撤回德比鞋的那一次计数。[补记](../handoffs/four-seasons/log.jpg) |
| 保持德比鞋的记录，回首页选择「唤醒闲置」并重搭 | 影片中的牛仔夹克已 52 天没穿。「就穿这套」只留计划，确认「按这套穿了」后才变为 10 天、1 件闲置。搭配会随条件改变。[推荐依据](../handoffs/four-seasons/rediscover.jpg) |
| 进入四季衣志，依次打开春夏秋冬 | 每季两套男装，可查看原搭配与替代差异。逐件确认，只留一件或整套带入推荐。空衣橱提示缺件。[衣志](../handoffs/four-seasons/journal-1440.jpg) · [逐件替换](../handoffs/four-seasons/fit.jpg) · [固定整套](../handoffs/four-seasons/fixed.jpg) |
| 切到真实衣橱，从添加衣物进入拍照或选文件 | 新库中没有示例记录。照片在本机处理，核对识别草稿后再保存。重开仍能看到确认资料。权限被拒可选文件或手填。[识别草稿](../handoffs/four-seasons/clip.jpg) |
| 从我的偏好导出，再到新的浏览器环境预览恢复 | 仅空的真实衣橱可以接收备份。单品、白底图、实穿与设置可重读。含个人资料的备份请自行妥善保存。 |

## 版式与素材

深海军蓝、象牙白与低饱和铜色贯穿六个入口。衬线标题和留白区分杂志导读与操作区，单品、次数和操作文字保持可扫读。专题按季节排成双页，窄屏顺序阅读。首页将今天的搭配和实穿依据放在一起，拍照、补记与替换保留在对应操作位置。[手机首页](../handoffs/four-seasons/home-390.jpg) · [手机衣志](../handoffs/four-seasons/journal-390.jpg)

[原刊索引](MENSWEAR-SOURCES.md)列出完整来源页、穿法与简化处。原刊为 Ralph Lauren 官方男装造型册与户外特刊。公开站、影片及此处截图只使用项目已有示例和虚构记录。另在本机对照了八套原片和六件可选商品图。公开页面不会自动请求品牌图片。冬装只演示暖冬或室内层次。

[一分钟影片](../../public/demo/wearwise-60s.mp4)由实际界面操作画面剪辑。1920 × 1080，30 帧每秒，1,800 帧，H.264，静音。用现有照片模拟相机，真实运行本机模型。补记段从初始库重新开始。已完整解码，浏览器验证首次点击才取片、时长 60 秒、跳转到第 47 秒、[21 条中文画面说明](../../public/demo/wearwise-60s.zh.vtt)、文字版和 Esc 关闭后焦点返回。

## 本机检查

基线为 [bb34a46](https://github.com/dinggegu-dot/wearwise/commit/bb34a460976c4a6246665a52e54694fade3bc938)。macOS，Node.js 22.23.2，Playwright 1.64.1，正式 Google Chrome 159.0.8154.113。每次测试使用独立数据。远端工作流的结果须另查任务所关联的 PR。

| 核对项 | 实测范围 |
| --- | --- |
| 构建与单元 | 类型检查、Node 生产构建、Pages 静态导出和两份导出模型校验通过。Vitest 346 项通过、2 项条件跳过（独立模型评测另跑通过，付费服务未跑）。进度脚本 10 项通过。 |
| 浏览器 | Node 生产 84 项通过，开发 84 项通过。静态站 15 项通过，含 2 项需本机目录的商品样本测试。仓库常规静态检查覆盖其余 13 项。 |
| 布局与键盘 | 首页、衣橱、推荐、灵感、偏好、衣志在 320、390、740、761、820、962、1024、1440 像素共 48 个视图核对横向溢出和坏图。另测减少动态效果、弹窗和键盘关闭。窄屏由 Chrome 模拟。 |
| 实穿、记忆与数据库 | [排序](../../tests/decisions/rotation.test.ts)、[存储](../../tests/decisions/storage.test.ts)、[备份](../../tests/decisions/backup.test.ts)、[整链路](../../e2e/helpers/seasons.ts)覆盖补记、修改、撤销、暂停、禁用记忆、旧库迁移、并发保护、空库恢复与双库隔离。迁移测试用隔离的 fake-indexeddb，真实浏览器另测 IndexedDB 的写入和重读。 |
| 图片与识别 | [模拟相机](../../e2e/helpers/camera.ts)覆盖晚到的媒体流、权限被拒、白底、改名和保存。浏览器实际运行 BiRefNet 和 CLIP，30 张男装图的大类均命中，10 张配件均拒识。单独跑模型时有一件开衫被误分。[样本、误差和复测步骤](LOCAL-RECOGNITION.md) |
| 独立复核 | 分别复核数据层与界面流程。修复了旧记录异常导致迁移失败、旧请求覆盖新条件、快捷场景重开已停用内容、手改颜色与自动名称不一致等问题，已补回归。独立代码复核与 GitHub 的正式审查记录分开计算。 |

不调用付费模型。外部天气与云端接口的异常和授权分支以受控响应验证。未实测实体手机相机、移动系统浏览器或真实付费推理。款型、颜色和厚薄需用户核对。图片识别首次完整下载约 188 MB 权重，弱网可先手填。个人数据在本浏览器保存，不跨设备同步。

### 复跑

```bash
npm ci --legacy-peer-deps
bash scripts/install-birefnet-model.sh
bash scripts/fetch-clip.sh
npm run typecheck
npm test
node --test .github/scripts/progress.test.mjs
npm run build
npm run test:e2e
npm run build:pages
bash scripts/install-birefnet-model.sh --verify out/models/birefnet/model_fp16.onnx
bash scripts/fetch-clip.sh --verify out/models/clip/vision-q8.onnx
npm run test:e2e:pages
npm run test:e2e:dev
```

## 模型下载的追加验收

上述结果记录首版 [#48](https://github.com/dinggegu-dot/wearwise/pull/48)。针对上线后发现的 [#49](https://github.com/dinggegu-dot/wearwise/issues/49)，在 `8970590` 基础上新增以下检查。

- [权重加载与共享会话](../../tests/media/model-download.test.ts)使用小型响应、模拟时钟与真实摘要计算。覆盖持续 128 秒的下载、短暂掉线、重连期间取消、服务器忽略区间、416、片段错位、过期缓存和损坏的权重。双请求时只有最后一人取消才会中断初始化。
- [入库队列](../../tests/round5/upload-tasks.test.ts)覆盖停止识别后手填保存、换图、迟到的进度、首件悬挂后继续处理。独立复核发现重试太急、白底卡死、续传前缀过期和首次推理失败时重复下载的问题，修复后均通过隔离复测。[显卡回退](../../tests/media/birefnet-session.test.ts)用模拟引擎测试，没有强制制造物理设备故障。
- 在[正式 Chrome](../../e2e/helpers/camera.ts)中人为截断第一次响应，核对下一次请求从 524,288 字节开始。完成真实白底后暂停识别，手填并保存，重新打开仍有白底图。另将每份模型的正常文件截到中间，核对 320、390、1440 像素下的进度、停止操作与弹窗宽度。[白底](../handoffs/four-seasons/white-loading-320.png) · [图文识别](../handoffs/four-seasons/clip-loading-390.png)
- 2026 年 12 月 28 日复跑，类型检查、两种构建和模型校验通过。单元 363 项通过、2 项按条件跳过，进度脚本 10 项通过。Chrome 生产和开发各 85 项、静态站 16 项通过（含两项可选目录测试）。远端结果见本任务关联 PR。发生下载问题可先手填。回退下载界面和加载器时无需更改 v5 数据库，不清理用户数据。

## 从实穿记录带入

[问题 #51](https://github.com/dinggegu-dot/wearwise/issues/51) 来自仓库外的独立空库实验。16 件男装、8 天虚构记录、每季两套，原有严格匹配需手选 22 个位置。保持衣物和历史不变，改为在八套中各选择一次真实衣橱的测试日期。逐件核对 30 个位置和生成结果，全部相符，没有补选。近 30 天仍为 2 个实穿日。另测了没有历史的空白日历。这一结果描述复用已存记录所需的操作，不能当作自动匹配准确率。

1. [Chrome 用例](../../e2e/helpers/seasons.ts)覆盖键盘选择、撤回手选与固定、换件、推荐、实穿天数和第二页撤销。实机浏览器按 320、390、520、761、1024、1440 像素宽度检查弹窗。[窄屏列表](../handoffs/four-seasons/history-list-320.png)与[桌面带入](../handoffs/four-seasons/history-from-1440.png)来自项目示例。
2. [候选与事务](../../tests/decisions/journal.test.ts)覆盖换鞋、改名、删除、暂停、恢复日、过期版本和回滚。最近 30 条含计划、跳过与实穿，先限定条数再排除未穿过的记录。三件和四件造型不混用。
3. 独立复核发现确认期间另一页删来源、最后一条不可用后撤回丢失焦点。修复后用两个独立连接模拟写入，十个场景通过。Chrome 另实测在另一页暂停最后一件可用外套，旧来源停止提交，键盘撤回后焦点回到可用的上衣选择框。无新增表或外部服务。

本次版本在 2026 年 12 月 28 日复测。类型、服务端构建、静态导出和双模型校验通过。单元 366 项通过、2 项按条件跳过，进度脚本 10 项通过。正式 Chrome 生产与开发各 87 项、静态站 18 项通过，后者包含两组仓外商品目录。下方回退方法同样适用，本次不需要迁移运行数据。

## 数据保护与回退

示例和真实衣橱在不同的 IndexedDB 中。Dexie v5 按衣物和日期维护实穿索引，保留旧记录与手改。个人衣橱数据未用于测试。需要排查个人衣橱时先在原浏览器导出未加密的 `.wearwise`，妥善保管。在另一份空库验证预览、恢复、件数和穿着日期，原库保持原状。

共享历史用新 PR 逐项 revert 并跑回归。涉及已升级的库时，回退界面或排序仍须保留 v5 开库和读写兼容，必要时补前向修复。直接发布只认识旧版本的代码可能导致浏览器拒绝开库。不要清空个人库或覆盖唯一备份。发布后核对站点首页、四季链接、视频跳转、模型加载及旧记录。
