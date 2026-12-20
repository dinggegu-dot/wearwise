# WearWise · AI 智能衣橱

早上有课堂汇报，结束后还要步行去咖啡馆。衣柜里有衬衫、牛仔裤和几双鞋，哪几件穿在一起，既适合今天的天气，也方便走路？WearWise 从你**已经拥有的衣物**中搭出一整套，告诉你为什么这样选。你可以只换一双鞋，也可以告诉它哪些偏好值得下次记住。

[**🌐 打开免 Key 在线完整体验版**](https://dinggegu-dot.github.io/wearwise/) · [**▶ 观看四分钟实机 Demo**](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4) · [GitHub 上的 MP4 原件](public/demo/wearwise.mp4) · [演示资料](docs/demo/README.md) · [在本机运行完整 AI 版](#在本机运行完整-ai-版)

[![播放 WearWise 产品演示，封面展示同一人在三种场合的穿搭](public/demo/cover.jpg)](https://dinggegu-dot.github.io/wearwise/demo/wearwise.mp4)

**零门槛在线体验**：点击上方 [在线完整体验版](https://dinggegu-dot.github.io/wearwise/) 即可免 Key 直接体验全部五个页面（首访自动载入 **12 件实拍白底胶囊衣橱**、预置首页今日穿搭、真实穿搭灵感与三源长期审美记忆；支持一键试玩 3 张真实生活原照「白底抠图对照 + AI 结构化判断说明」、3 组典型场景一键搭配、单件冻结替换、单轮/永久反馈状态机、浏览器端 BiRefNet 实时白底抠图，并支持按需填入你自己的 OpenRouter API Key 直连云端大模型，仅暂存当前标签页 `sessionStorage`）。视频使用正式 Chrome 录制完整云端 AI 流程，保留真实中文界面并配有英文旁白和同步字幕。[下载 MP4](https://github.com/dinggegu-dot/wearwise/raw/refs/heads/main/public/demo/wearwise.mp4) · [英文字幕 SRT](public/demo/wearwise.en.srt) · [英文旁白全文](docs/demo/narration.en.md)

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

首页显示所选城市的天气、当前与体感温度、当天温度范围，以及衣橱总数和最近添加的衣物。点“生成今日穿搭”，即可结合当天的天气和长期偏好获得一套建议。首页与推荐页共用城市选择，各自保存搭配结果；在首页换一套，回来仍可继续调整推荐页的那一轮。

### 我的衣橱 · 把实物变成可搭配的单品

单件或批量上传照片后，先确认要处理的衣物。系统生成白底图，并建议名称、类别、颜色、版型、厚薄及风格等标签。保存前可以对照原图，修改识别结果。视频里的燕麦色毛衣就是这样加入的第 12 件衣物：系统识别出了圆领、米色和简约风，材质保留为“不确定”。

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

上传街拍、穿搭截图或过去的全身照，AI 会给出名称、配色、风格、版型、层次和场景等分析。你可以修改文字、增删标签，再把它存入灵感库。视频里的咖啡馆照片包含风衣、针织衫、长裤和皮鞋，用户留下的喜好只有“温润的中性色”和“轻松的叠穿”。参考图保存在灵感库，实际生成搭配时仍从自己的衣橱选衣。

![穿搭灵感页面展示咖啡馆全身参考图，以及 AI 返回的配色、层次与场景分析](public/demo/inspiration.jpg)

### 我的偏好 · 管理下次还想用的记忆

这里可以看到一条喜好的来历。**明确偏好**来自主动填写，例如“喜欢直筒裤”；**灵感归纳**来自已确认的灵感分析；**永久反馈**保留对某一整套的评价、原因和当时的搭配快照。三类记录都可以查看、修改或删除。推荐页的长期记忆开关决定新一轮是否读取这些记录。

## 在本机运行完整 AI 版

需要 Node.js **22.12 或更高版本**、npm，以及能够调用所选模型的 OpenRouter API Key。当前 `main` 分支已合入第 12 轮完整产品代码：

```bash
git clone https://github.com/dinggegu-dot/wearwise.git
cd wearwise
npm ci --legacy-peer-deps
cp .env.example .env.local
```

在本机 `.env.local` 填写 `OPENROUTER_API_KEY`。模板中的 `AI_MODEL` 用于视觉识别与推荐，`OPENROUTER_BACKGROUND_MODEL` 用于白底图片编辑。然后启动网站：

```bash
npm run dev
```

打开 [本机 WearWise](http://127.0.0.1:3000)，使用“真实衣橱”。准备至少一件上衣、一条下装和一双鞋来走通第一次推荐；再加入第二双鞋，就可以验证指定替换时其他衣物是否保留。[录制版本的配置模板](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/.env.example) · [独立验收记录](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/docs/handoffs/ROUND-12.md)

## 数据、服务与项目资料

- **数据保存。** 衣物、白底图、已保存的灵感、偏好和搭配结果存放在当前浏览器的 IndexedDB。清除站点数据会清空这个浏览器里的衣橱。衣物录入保存白底图和确认后的资料，灵感库保留用户选择保存的参考原图。
- **外部服务。** 天气来自 Open-Meteo。云端识别、白底处理、灵感分析及模型推荐通过本机 Next.js 服务请求 OpenRouter；相关图片或推荐所需的衣物与条件会随请求发送，模型调用使用该账户额度。API Key 只在服务端配置。
- **技术与验证。** 五个页面使用 Next.js、React 和 TypeScript，Dexie 管理本地数据。项目使用 Vitest 和 Playwright 验证数据规则及 Chrome 操作流程。[第 12 轮验收](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/docs/handoffs/ROUND-12.md) · [第 11 轮集成交接](https://github.com/dinggegu-dot/wearwise/blob/acf8459d965ae5843a379d942590a84ed523505c/docs/handoffs/ROUND-11.md)
- **演示配套资料。** [成片分镜、演示衣橱与实录验证](docs/demo/README.md) · [按时间阅读英文旁白](docs/demo/narration.en.md) · [完整产品验收版](https://github.com/dinggegu-dot/wearwise/tree/acf8459d965ae5843a379d942590a84ed523505c)
- **设计与团队。** [网页功能概述](docs/project/WEB-FUNCTION-OVERVIEW.md) · [推荐依据与记忆规则](docs/project/RECOMMENDATION-MEMORY-RULES.md) · [十二轮协作计划](https://github.com/dinggegu-dot/wearwise/issues/10) · [团队工作台](team/README.md) · [提交与合并指南](team/提交与合并指南.md)
- **许可。** 项目尚未指定开源许可证；复用或分发请联系项目所有者。[第三方软件声明](THIRD_PARTY_NOTICES.md)
