// 可选离线实测。输入是测试者本地已有的单品图，不下载原刊或上传照片。
// 编号按 2026 Fall/Holiday Issue 5 的 PDF 页序和图片对象顺序，从 0 计图。
export const editorial:Record<string,string> = {
  '07-01':'outerwear','07-04':'top','17-02':'bottom','17-03':'outerwear','21-03':'outerwear',
  '25-01':'outerwear','25-02':'top','25-08':'top','25-10':'shoes','25-12':'top','25-15':'outerwear',
  '27-03':'top','27-07':'top','27-10':'shoes',
  '17-06':'reject','17-12':'reject','25-03':'reject','25-14':'reject','27-08':'reject','27-09':'reject'
};

// 留出目录在确定类别词表后才评测，单独报告，保留误判。
export const holdout:Record<string,string> = {
  '05-knit':'top', // 麻花套头毛衣
  '05-shawl':'top', // 翻领针织衫
  '13-cardigan':'top', // 棕色开衫
  '04-vest':'top', // 费尔岛针织背心
  '06-leather':'outerwear', // 皮革外套
  '13-duffel':'outerwear', // 牛角扣大衣
  '22-blazer':'outerwear', // 海军蓝西装
  '27-quilted':'outerwear', // 蓝色绗缝外套
  '11-chino':'bottom', // 棕色斜纹裤
  '15-straight':'bottom', // 靛青直筒牛仔裤
  '15-faded':'bottom', // 浅色牛仔裤
  '32-black':'bottom', // 黑色长裤
  '04-boots':'shoes', // 高帮工作靴
  '21-ankle':'shoes', // 棕色短靴
  '21-lace':'shoes', // 系带皮靴
  '32-blackboots':'shoes', // 黑色短靴
  '13-pack':'reject', // 背包
  '13-weekender':'reject', // 旅行袋
  '21-belt':'reject', // 皮带
  '32-bag':'reject', // 旅行袋
};
