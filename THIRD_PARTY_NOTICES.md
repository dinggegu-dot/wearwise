# 第三方源码声明

- Closet Kit，MIT，Giovanni Everduin；固定提交 `b2cc6b21a7fbda0f73a0ce20aa7b574109494e93`，来源 `lib/imageClient.ts`，改编浏览器 Canvas 图片缩放至 `src/modules/media/browser-image-processor.ts`，增加格式和尺寸校验、取消与资源释放。许可见 `third_party/licenses/closet-kit-MIT.txt`。
- Wearly，MIT，Wearly contributors；固定提交 `66f4c1351eb8368d7cddf0e885f5a957ce25835f`，来源 `src/lib/weather.ts`，改编 WMO 分类及中文文案至 `src/modules/weather/domain/weather-code.ts`。许可见 `third_party/licenses/wearly-MIT.txt`。

- Wearly，MIT，固定提交 `66f4c1351eb8368d7cddf0e885f5a957ce25835f`；将 `tests/engine.test.ts` 的可用衣物和不同组合行为用例适配至 `tests/recommendation/engine.test.ts`；许可见 `third_party/licenses/wearly-MIT.txt`。

- Wearly，MIT，固定提交 `66f4c1351eb8368d7cddf0e885f5a957ce25835f`；参考 `src/lib/ai.ts` 的超时/取消组合与候选确认流程，适配至 `src/modules/recognition/infrastructure/qwen.ts` 和衣物录入界面；许可见 `third_party/licenses/wearly-MIT.txt`。

- sharp 0.35.5（Apache-2.0）为 Next.js 现有锁文件中的可选依赖；本地识别 API 复用该解码器校验 JPEG。未新增安装，缺失时接口安全关闭。

## 本机图像模型

- [OpenAI CLIP](https://github.com/openai/CLIP) 使用 [MIT 许可](public/models/clip/LICENSE)。本机图像编码器和离线文本原型采用 [Xenova/clip-vit-base-patch32](https://huggingface.co/Xenova/clip-vit-base-patch32) 的 ONNX 转换版本，修订号 `6b7c523703ae26e39be4b03774966f8571c7f523`。来源、验证与限制见[本机图文识别](docs/project/LOCAL-RECOGNITION.md)。
- [BiRefNet lite 512](https://huggingface.co/studioludens/birefnet-lite-512) 的来源、校验值与授权文本分别见[准备脚本](scripts/install-birefnet-model.sh)和[模型许可](public/models/birefnet/LICENSE)。
- 四季衣志是独立的编辑选题。Ralph Lauren 及相关刊名用于标识原刊。公开仓库和影片使用项目既有示例图，品牌目录照片不随分发。见[来源记录](docs/project/MENSWEAR-SOURCES.md)。
