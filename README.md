# WearWise · AI 智能衣橱

早上有课堂汇报，结束后还要步行去咖啡馆。衣柜里有衬衫、牛仔裤和几双鞋，哪几件穿在一起，既适合今天的天气，也方便走路？WearWise 从你**已经拥有的衣物**中搭出一整套，告诉你为什么这样选。你可以只换一双鞋，也可以告诉它哪些偏好值得下次记住。

[**🌐 打开免 Key 在线完整体验版**](https://dinggegu-dot.github.io/wearwise/) · [**▶ 观看四分钟实机 Demo**](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4) · [GitHub 上的 MP4 原件](public/demo/wearwise.mp4) · [演示资料](docs/demo/README.md) · [在本机运行完整 AI 版](#在本机运行完整-ai-版)

[![播放 WearWise 产品演示，封面展示同一人在三种场合的穿搭](public/demo/cover.jpg)](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4)

**先试一套。** 在示例衣橱找到白色棉质衬衫，点「用这件搭」，写下「上班，步行，不穿小白鞋」。点「生成穿搭」后，白衬衫留在清单里，小白鞋不参与筛选。点「就穿这套」留下当天的选择。换一轮后仍能在「穿着记录」里看到它。

上方公开站点、视频和下方实录说明对应已发布版本。这一轮的改动和验证范围见[日常穿搭设计](docs/project/DAILY-DECISIONS.md)与[实测记录](docs/project/DAILY-DECISIONS-VERIFICATION.md)。

## 跟着视频逛一遍

| 跳到 | 画面里可以看到什么 |
| --- | --- |
| [00:00](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=0) | 出门前的选择：课堂汇报之后，还要去和朋友喝咖啡。 |
| [00:20](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=20) | 首页把深圳当天的天气、衣橱概况和今日穿搭放在一起。 |
| [00:35](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=35) | 上传床上的毛衣照片，核对原图、白底图与识别标签，改名后存入衣橱。 |
| [01:15](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=75) | 开启天气和长期记忆，选简约风、学习场景，生成完整平铺搭配并查看依据。 |
| [02:25](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=145) | 白球鞋换成黑色乐福鞋，再换整套、填写反馈并按反馈调整。 |
| [03:00](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=180) | 上传完整穿搭参考图，查看 AI 对配色与叠穿的分析，编辑后保存。 |
| [03:30](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=210) | 回到“我的偏好”，查看手填偏好、从灵感中归纳的内容和带搭配快照的永久反馈。 |
| [03:50](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4#t=230) | 看这一天最终选中的三件衣物。 |

## 从一件衣服到一整套穿搭

### 首页 · 今天可以怎么穿

首页显示所选城市的天气和当天搭配，支持原地调整要求与回看本轮。示例模式会标出示例天气。首页与推荐页各自保留条件和结果，城市与当天已选穿搭可以跨页查看。

### 我的衣橱 · 把实物变成可搭配的单品

可以直接填写名称、类别和颜色并快速保存。照片支持单张或批量添加。本机模型负责生成白底图，云端识别和云端白底处理可分别配置。处理方式会在上传处显示，保存前请对照照片检查。鞋履详情可以单独标记「好走」或「磨脚」。

衣橱按上衣、下装、外套、连衣裙和鞋履分类。已经入库的单品可以编辑或删除。比如外套送洗时，可以设置暂停推荐和恢复日期，让它继续留在衣橱里，同时从这几天的新推荐候选中移出。

![真实上传界面中，床上的毛衣原照、白底结果及可编辑的识别属性并排显示](public/demo/wardrobe-upload.jpg)

### 穿搭推荐 · 看见整套，也知道为什么

每轮可以独立设置四项条件，点击“生成穿搭”后一起生效。

| 条件 | WearWise 如何使用 |
| --- | --- |
| 长期记忆与偏好 | 读取你明确写下的要求、保存灵感后归纳出的喜好，以及选择永久保留的反馈。 |
| 天气 | 使用所选城市当天的天气。首页与推荐页支持深圳、广州、上海、北京、成都和杭州。 |
| 本次喜好 | 可以手选风格、补充文字，也可以上传参考图随本轮推荐一起使用。视频中选了“简约风”。 |
| 本次场景 | 可选学习、上班、约会、朋友聚会、运动健身或户外，也能补充“课堂汇报，结束后步行去咖啡馆”这样的具体安排。 |

这次实录中，WearWise 从衣橱里选出**白色棉质衬衫、浅灰色直筒休闲裤和低帮小白鞋**。平铺图下方列出同一套衣物的照片、名称、搭配理由和实际生成依据。若可用衣物不足，页面会提示需要补充或恢复的类别。

![推荐结果由衣橱中的白衬衫、浅灰裤和白球鞋组成，左侧显示深圳天气和已启用的条件](public/demo/outfit.jpg)

**调整与反馈。** 点某一件的“换掉这件”，会保留其余单品。实录中，白球鞋换成了黑色乐福鞋，衬衫和裤子都留在原位。点“换一套”则重新寻找组合，这次得到米白 T 恤、浅蓝牛仔裤和小白鞋。你可以为当前搭配选“喜欢”或“不喜欢”，并写下具体原因。

- **仅本轮适用**适合“今天想穿方便走路的鞋”。一次反馈会沿用到本轮后续调整，下一次点击“生成穿搭”并成功后结束。
- **永久适用**适合“我平时就喜欢舒适、便于步行的搭配”。保存后可立即根据反馈换一套，也可保留眼前的结果。下次开启长期记忆时，这条反馈仍可参与推荐。

### 穿搭灵感 · 留下参考图里真正喜欢的部分

免 Key 时只提取图片整体色调，背景也会影响结果。支持手动补充特点，只有确认保存的明确喜好才会归纳成长期偏好。有云端能力时，可以让模型分析图片。点「按这张搭」选择参考标签，只把标签带到推荐草稿，原图仍留在灵感库。

![穿搭灵感页面展示咖啡馆全身参考图，以及 AI 返回的配色、层次与场景分析](public/demo/inspiration.jpg)

### 我的偏好 · 管理下次还想用的记忆

这里可以看到一条喜好的来历。**明确偏好**来自主动填写，例如“喜欢直筒裤”；**灵感归纳**来自已确认的灵感分析；**永久反馈**保留对某一整套的评价、原因和当时的搭配快照。三类记录都可以查看、修改或删除。推荐页的长期记忆开关决定新一轮是否读取这些记录。

## 本机运行

需要 Node.js 22.12 或更高版本和 npm。在当前版本的项目目录执行以下命令。已经准备好依赖的工作树可以直接启动。

```bash
npm ci --legacy-peer-deps
npm run dev
```

打开[本机 WearWise](http://127.0.0.1:3000)。默认进入真实衣橱，点「切换示例模式」可以先试 12 件示例衣物。不填密钥也可以用本机推荐、手动录入和灵感取色。本机照片白底处理需要单独准备[项目指定的 BiRefNet 权重](scripts/install-birefnet-model.sh)。模型缺失时仍可手动录入。

如需云端能力，可参考 [.env.example](.env.example) 配置本机 `.env.local`。同时设置 `OPENROUTER_API_KEY` 和 `AI_MODEL` 可启用模型推荐、识别和灵感分析。白底处理单独使用 `OPENROUTER_BACKGROUND_MODEL` 与密钥。云端请求可能产生费用，密钥不要提交到仓库。

## 数据、服务与项目资料

- 衣物、资料、照片、搭配结果和穿着记录保存在当前浏览器的 IndexedDB。更换设备、域名或清除站点数据前，到「我的偏好 → 本机数据与备份」下载 `.wearwise` 文件。文件未加密，单份上限 256 MB。恢复先预览，只允许写入空的真实衣橱。不包含推荐轮次、草稿、临时参考图和密钥。
- 真实天气取自 Open-Meteo。Node 免 Key 推荐在本机服务计算，静态网站免 Key 推荐在浏览器计算。两者都只从临时参考图取色。Node 云端推荐可以发送启用的参考原图。静态网站用户自带密钥时，推荐只发送参考图色调，灵感云端分析会发送原图。
- **技术与验证。** 五个页面使用 Next.js、React 和 TypeScript，Dexie 管理本地数据。项目使用 Vitest 和 Playwright 验证数据规则及 Chrome 操作流程。[第 12 轮验收](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/docs/handoffs/ROUND-12.md) · [第 11 轮集成交接](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/docs/handoffs/ROUND-11.md)
- **演示配套资料。** [成片分镜、演示衣橱与实录验证](docs/demo/README.md) · [按时间阅读英文旁白](docs/demo/narration.en.md) · [完整产品验收版](https://github.com/dinggegu-dot/wearwise/tree/acf8459d965ae5843a379d942590a84ed523505c)
- **设计与团队。** [网页功能概述](docs/project/WEB-FUNCTION-OVERVIEW.md) · [推荐依据与记忆规则](docs/project/RECOMMENDATION-MEMORY-RULES.md) · [十二轮协作计划](https://github.com/dinggegu-dot/wearwise/issues/10) · [团队工作台](team/README.md) · [提交与合并指南](team/提交与合并指南.md)
- **许可。** 项目尚未指定开源许可证；复用或分发请联系项目所有者。[第三方软件声明](THIRD_PARTY_NOTICES.md)
