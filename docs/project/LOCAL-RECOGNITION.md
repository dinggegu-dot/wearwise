# 拍照入库与本机图文识别

用手机拍一件衣服，用户可以先看白底结果，再核对名称、类别、颜色和厚薄。识别结果是可改的草稿。比如暖光下拍摄的白衬衫，可以修改颜色，自动命名也会随之更新。取过名字的衣物保留手填名称。只有确认保存时才写入单品和白底图。

## 从实际入口验证

1. 访问 [我的衣橱](https://dinggegu-dot.github.io/wearwise/wardrobe/)，点「添加衣物」。用 HTTPS 或回环地址打开，在「拍照入库」中允许视频取景。相机不需要麦克风。无法授权可用系统相机或相册，也可不带照片手动填写。
2. 在默认本机模式，拍照确认会处理背景并识别。选文件时，先核对白底，再点「本机识别」。JPG、PNG、WebP 单张限 10 MB，批量最多 12 件。让每张图只有一件主体。选中其他候选会更新款式、类别和厚薄。对照原片核对颜色，手填材质与版型。示例卡的白底图、标签为预设，不能作为模型实测。
3. 关闭窗口、重拍和取消时检查相机指示灯。照片留在本轮内存。白底失败时可重试，也可移除照片保留手填字段，不能把原背景当作成功白底存下。重做白底后重新确认，换图和迟到的旧结果不能覆盖新稿。
4. 使用真实衣橱，保存后刷新，查看详情。对多件录入，逐项检查、勾选并保存所选项。保存的图片和单品在浏览器 IndexedDB 中。重处理已保存衣物须重新选择原图。

## 第一次使用或网络中断

在「我的衣橱 → 添加衣物」选择一件衬衫。先观察[白底进度](../handoffs/four-seasons/white-loading-320.png)，白底完成后选「本机识别」，再看[图文进度](../handoffs/four-seasons/clip-loading-390.png)。进度条表示浏览器实际读到的解压后字节。取完文件还要校验和启动推理。相机确认后按以上次序自动运行。

- 模型文件连续 25 秒没有进展或连接中断，本次加载最多重连两次。已取回的字节留在当前任务中。服务端支持区间请求时从断点开始，返回完整文件时从头覆盖。响应范围和文件摘要必须符合当前版本。关闭页面后能否复用完整文件取决于浏览器缓存。
- 如果图文处理太慢，点「停止识别，保留白底图」，可以直接填写并保存。若白底仍未完成，可移除图片，保留手填字段。关闭或换图会停止等待，旧请求不能回填。离线或设备不支持推理时可以不用图片建档。
- 本机处理 95 秒没有阶段进度会结束等待，使批量队列继续。用户取消后不再复用正在执行旧请求的会话。硬件如果不支持即时中断，等该次运行返回才释放。普通会话空闲 60 秒后释放。首次 WebGPU 推理失败可以用相同权重切换到 CPU。
- 模型只向本站请求，不随请求携带衣物资料。分段请求不会传照片或写入备份。首次下载建议使用稳定网络。进度、错误与关闭逻辑见[下载](../../src/modules/media/model-download.ts)、[会话](../../src/modules/media/model-session.ts)和[入库任务](../../src/modules/wardrobe/upload-tasks.ts)。

## 模型与边界

| 工作 | 实际实现 | 应当核对的部分 |
| --- | --- | --- |
| 白底 | [BiRefNet lite 512](https://huggingface.co/studioludens/birefnet-lite-512) FP16，98,484,532 字节 | 同色背景、衣架、鞋带和细边 |
| 图文匹配 | [CLIP ViT-B/32 的量化 ONNX 图像模型](https://huggingface.co/Xenova/clip-vit-base-patch32)，89,117,001 字节，224 × 224 等比置于白底 | 最接近的三种款式，分类边界及图案 |
| 辅助取色 | RGB 色块分布与款式对应的颜色文本相似度，仅在两者有共同证据时修正暖灯色偏 | 阴影、近白色、拼色、皮革高光 |
| 可选云端 | Node 支持配置服务端识别和白底处理。静态页可由使用者自行配置 OpenRouter | Node 在线模式先确认整图或框选区域。静态页的「云端识别白底图」先确认再发送白底图，可能计费 |

默认推荐和手填都不要求加载识别模型。第一次完整使用白底加本机识别时，两份权重合计约 188 MB，另有运行库和词向量。模型按需加载。实际缓存由浏览器决定，弱网或内存不足时可先手填。没有后台上传个人衣橱、跨端同步或自动训练。

[文本向量脚本](../../scripts/build-clip-labels.mjs)将每个英文短语放入三种摄影语境，分词、编码再平均归一化，生成 60 组款式或拒识向量与 98 组颜色向量。文本模型只在维护词表时运行。浏览器用同一图像向量做余弦排序，拒绝非目标类别或最高分低于 0.18 的输入。分值不等同于概率。厚薄依款式估计，不推断真实成分。

## 可复跑的检查

在仓库根目录使用 Node 22 和正式 Google Chrome。已装好依赖后按需准备权重。两个脚本会验证文件长度和 SHA-256。普通页面访问不下载原始目录。

```bash
bash scripts/install-birefnet-model.sh
bash scripts/fetch-clip.sh
WEARWISE_CLIP_EVAL=1 npm test -- tests/recognition/catalog.test.ts --silent=false
npm run build:pages
npm run test:e2e:pages -- e2e/pages/seasons.spec.ts
```

维护文本原型时，准备 [同一版本](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523) 的 `tokenizer.json` 与 `onnx/text_model_quantized.onnx`，将两文件放在同一个本机目录再运行 `node scripts/build-clip-labels.mjs "$CLIP_TEXT_DIR"`。两个输入都须通过脚本内固定的校验值。日常构建直接使用已提交的词向量。

如果测试者已在仓库外准备下述两组本机图片，分别以 `WEARWISE_CATALOG_DIR` 和 `WEARWISE_HOLDOUT_DIR` 指向它们。缺省时普通 CI 只用仓库示例，目录用例不请求原刊。完整核验在静态构建之后运行。

```bash
export WEARWISE_CATALOG_DIR=/path/to/pieces
export WEARWISE_HOLDOUT_DIR=/path/to/holdout
WEARWISE_CLIP_EVAL=1 npm test -- tests/recognition/catalog.test.ts --reporter=verbose --silent=false
npm run test:e2e:pages -- e2e/pages/catalog.spec.ts
```

## 2026 年 12 月 28 日实测

计数只评估上衣、外套、下装、鞋履四大类和配件拒识。[单件测试](../../tests/recognition/catalog.test.ts)直接读图。另用[浏览器测试](../../e2e/pages/catalog.spec.ts)逐件选文件，让真实白底与图文模型串行推理。浏览器测试阻止所有外站、携带请求正文或非读取的请求，并关闭 trace、视频和截图。

| 样本 | 数量 | 直接分类 | 浏览器白底后分类 |
| --- | ---: | ---: | ---: |
| WearWise 示例男装 | 12 | 12 / 12 | 另用相机测试覆盖衬衫 |
| Polo 开发集男装 | 14 | 14 / 14 | 14 / 14 |
| Polo 配件 | 6 | 拒识 6 / 6 | 拒识 6 / 6 |
| Double RL 留出男装 | 16 | 15 / 16 | 16 / 16 |
| Double RL 留出配件 | 4 | 拒识 4 / 4 | 拒识 4 / 4 |

最初 Polo 组直接分类命中 13 件衣物，只拒识 2 件配件。加入非目标短语等调整后才有上表成绩。第二册在类别词表确定后使用，后续做颜色核对也查看了其中样本，不能视为独立的颜色评测。直接读图时 `13-cardigan` 误判为羽绒服，抠图后能归为上衣。浏览器中牛角扣大衣仍可能显示为羽绒服，短靴可能显示为长靴。衣物数量小、来自商品摄影，不能据此估计任意生活照片的识别率。模拟相机使用已有的暖光照片，白底、图文推理与保存使用真实程序。没有调用付费服务或使用实体手机摄像头。

## 原片索引

- [Polo 户外特刊第 5 期](https://www.ralphlauren.com/on/demandware.static/-/Library-Sites-RalphLauren_NA_Library/default/dw8cae53d0/rlmag/images/Magazine-Issues/2026/10-Oct/Oct-HP/POLO_NEWSPAPER_FALL_HOLIDAY2026.pdf) 使用 PDF 页序与该页图片对象的零起始序号。以 pypdf 的 `page.images` 枚举，按 `polo-页号-序号.jpg` 命名，均补齐两位。转成 JPEG 时最长边 1250 像素、质量 94。选取的 20 个编号与预期类别见[清单](../../tests/fixtures/men-catalog.ts)。
- [Double RL 目录](https://www.ralphlauren.com/on/demandware.static/-/Sites-RalphLauren_US-Library/default/dwbbc72026/img/202012/20201208-m-double-rl-lp/double-rl-catalog-2.pdf) 使用以下单件区域。文件以编号加 `.jpg` 命名。坐标以 36 dpi 页面左上为原点，先乘 4，再按 144 dpi 渲染对应区域，JPEG 质量 96。保留原比例与原刊背景。下表用于复核样本边界，仓库不附原图。

| 编号 | PDF 页 | x, y, 宽, 高 | 预期 |
| --- | ---: | --- | --- |
| 05-knit | 5 | 307, 54, 120, 124 | 麻花套头毛衣 · top |
| 05-shawl | 5 | 429, 46, 128, 135 | 翻领针织衫 · top |
| 13-cardigan | 13 | 58, 220, 108, 121 | 棕色开衫 · top |
| 04-vest | 4 | 56, 221, 70, 104 | 费尔岛针织背心 · top |
| 06-leather | 6 | 70, 108, 210, 222 | 皮革外套 · outerwear |
| 13-duffel | 13 | 306, 49, 120, 159 | 牛角扣大衣 · outerwear |
| 22-blazer | 22 | 360, 106, 176, 252 | 海军蓝西装 · outerwear |
| 27-quilted | 27 | 435, 222, 143, 151 | 蓝色绗缝外套 · outerwear |
| 11-chino | 11 | 404, 63, 71, 125 | 棕色斜纹裤 · bottom |
| 15-straight | 15 | 45, 53, 72, 137 | 靛青直筒牛仔裤 · bottom |
| 15-faded | 15 | 216, 53, 72, 140 | 浅色牛仔裤 · bottom |
| 32-black | 32 | 220, 228, 69, 148 | 黑色长裤 · bottom |
| 04-boots | 4 | 240, 309, 54, 39 | 高帮工作靴 · shoes |
| 21-ankle | 21 | 220, 65, 59, 56 | 棕色短靴 · shoes |
| 21-lace | 21 | 156, 143, 66, 49 | 系带皮靴 · shoes |
| 32-blackboots | 32 | 136, 302, 64, 74 | 黑色短靴 · shoes |
| 13-pack | 13 | 72, 46, 79, 84 | 背包 · reject |
| 13-weekender | 13 | 198, 136, 91, 81 | 旅行袋 · reject |
| 21-belt | 21 | 42, 292, 84, 77 | 皮带 · reject |
| 32-bag | 32 | 40, 298, 81, 77 | 旅行袋 · reject |

可选本机对照模式只开放其中六件单品和[四季八套原刊造型](MENSWEAR-SOURCES.md)。读者须自行提供有权使用的素材，目录放在项目与导出物之外。打开本机站点后，进入示例模式的「添加衣物 → 试用 Double RL 男装原片」，可以逐件试用。
