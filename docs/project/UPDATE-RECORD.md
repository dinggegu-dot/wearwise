# 本轮更新记录

## 2026 年 12 月 28 日 · 首页先展示搭配

[四季试搭 #52](https://github.com/dinggegu-dot/wearwise/pull/52) 已[发布](https://github.com/dinggegu-dot/wearwise/actions/runs/52313353723)。对该版本的空缓存实测发现，首页需要等待 13 张示例照片和本机事务，限速下九张图片触发超时。

[首次打开 #53](https://github.com/dinggegu-dot/wearwise/issues/53) 将示例外观与数据初始化分开，保留原本的离线修复、分库和按需识别。衣志能先读，视频能先看，照片等待解码时保持原位。独立复核还发现示例库异常时会自动打开真实衣橱，已改为只读并提供重试。见[验收和回退说明](INSTANT-HOME-RESULTS.md)。

## 2026 年 12 月 28 日 · 从实穿带入四季试搭

[拍照与续传 #50](https://github.com/dinggegu-dot/wearwise/pull/50) 通过[远端检查](https://github.com/dinggegu-dot/wearwise/actions/runs/52307401365)并[发布](https://github.com/dinggegu-dot/wearwise/actions/runs/52309771480)后，本次工作以 `291278f` 为基线。正式站重新核对八套男装、实穿天数和闲置数量，影片可跳至第 47 秒。

[复用实穿 #51](https://github.com/dinggegu-dot/wearwise/issues/51) 由 16 件男装测试衣橱的试搭结果触发。保留原有自动匹配的款式和色系要求，另让用户选日期复用穿过的整套。实测 8 次选日带入 30 个单品位置，无需再逐一补选原本需要手填的 22 个位置。确认后在同一事务核对当前实穿来源、单品和草稿版本。候选消失时，撤回可把焦点交还给可用选择框。[操作和测试](FOUR-SEASONS-VERIFICATION.md#从实穿记录带入)。

## 2026 年 12 月 28 日 · 首次加载与断线恢复

[#48](https://github.com/dinggegu-dot/wearwise/pull/48) 通过[远端检查](https://github.com/dinggegu-dot/wearwise/actions/runs/52296094795)后[发布](https://github.com/dinggegu-dot/wearwise/actions/runs/52298000701)。正式 Chrome 从线上补记、重搭并确认实穿，近 30 天从 8 天增到 10 天，闲置从 3 件减到 1 件。八套男装均能打开，四件西装造型能固定后生成。60 秒影片可跳到第 47 秒，21 条画面说明可读，完整下载与提交一致。

首次加载图文模型时发现 [#49](https://github.com/dinggegu-dot/wearwise/issues/49)。已收到正常响应，浏览器却在固定 85 秒截止时停止读取。单独核对线上文件摘要正确。随后从两份线上权重的开头与中部各取 512 KiB，均获得与本机文件对应区间相同的字节。基于此结果为原有模型增加分段恢复、校验、进度和取消，不增加新的下载服务。使用方式与退回手填见[识别说明](LOCAL-RECOGNITION.md)。

## 2026 年 12 月 28 日 · 实穿轮换、拍照和男装衣志

[#47](https://github.com/dinggegu-dot/wearwise/issues/47) 在分支 `codex/wearwise-four-seasons` 继续日常穿搭改版。按单品和日期维护实穿索引。快速场景不重开旧图、天气或记忆。补记和修正会更新推荐依据。衣志、首屏、衣橱和一分钟演示采用同一组十二件男装。

选用项目已有 IndexedDB 和 ONNX Runtime。首次入库按需加载图像模型，用户可以看清楚识别建议再保存。独立复核后修复了异常旧记录阻断迁移、跨页迟到结果、图片和自动名称不一致等问题。暖灯下白衬衫一度误判棕色，现在结合颜色词向量和亮部判断，保留对低饱和、阴影和相近款式的限制说明。

[本次验收](FOUR-SEASONS-VERIFICATION.md) · [模型评测](LOCAL-RECOGNITION.md) · [八套原刊索引](MENSWEAR-SOURCES.md) · [当前状态](CURRENT-STATE.md)

## 2026 年 12 月 28 日 · 从一件衣物到当天选定

本地分支 `codex/wardrobe-decisions` 基于主线 `bb34a46`。重点是明确要求优先、整套换搭去重、推荐结果和实际穿着分开、可靠的本机迁移。复用现有 Node、静态 Pages 和两套按模式隔离的浏览器数据库。详见[产品范围与取舍](DAILY-DECISIONS.md)、[验证及边界](DAILY-DECISIONS-VERIFICATION.md)。未推送，未改变公开站点。

## 历史更新

2026-11-06，team-refresh-r2。用户明确要求更新 GitHub 现状/结构/分工建议、清理过时任务；随后明确 14 日须完成个人功能优化，20 日前完成团队对齐与最终产品。范围为文档和协作安排，不修改产品代码、不合并或部署。

核查：远程 main b97d95759986bcc901799f4700b61e45039cf86b；基础候选 92ee865ccf76d545534b8358e5c89288d5305ddf；#21 open、云端检查成功；#19 open，02 自认领账号 walkercell；其他账号未全部绑定。旧任务正文在更新前有本地快照，Git 文件历史保留。

变更：统一 README、团队入口、7 个人页、协作/提交指南/PR 模板；新增现状结构、优化建议、交付模板；旧架构/任务加历史提示；修正本地使用指南失效相对链接。#10、#11—#17 作为现行计划原地更新；重复岗位入口关闭替代；#8 按配置交付结项但未覆盖检查继续保留；#19 保留并说明对照新基线；#20 通过评论公告避免机器覆盖。

验证边界：本轮验证文档链接/DDL/任务映射、远程写入回读与独立文档验收；历史产品测试引用其原证据，不冒称再次执行产品测试。优化选题仍是建议，实际成员沟通、实现、14 日交付与20 日验收尚待进行。
