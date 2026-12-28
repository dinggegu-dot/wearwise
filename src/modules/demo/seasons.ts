import { DEMO_CATALOG, type DemoGarmentSpec } from './index';
import { isCandidate, type Garment } from '@/modules/wardrobe';
import type { SceneTag } from '@/shared/domain/tags';

export const seasons = ['春','夏','秋','冬'] as const;
export type Season = typeof seasons[number];
export const seasonTitles = {春:'Spring', 夏:'Summer', 秋:'Autumn', 冬:'Winter'} as const;

const editions = {
  springSummer: { title:'Double RL · Spring / Summer 2026', url:'https://www.ralphlauren.com/on/demandware.static/-/Library-Sites-RalphLauren_NA_Library/default/dw213baedc/content/pdf/RRL/RRL_SPSU26_Catalog.pdf' },
  fall: { title:'Double RL · Fall 2025', url:'https://www.ralphlauren.com/on/demandware.static/-/Library-Sites-RalphLauren_NA_Library/default/dw3fba7020/content/pdf/RRL/RRLFall25Catalog.pdf' },
  holiday: { title:'Polo · Outdoors Edition № 5', url:'https://www.ralphlauren.com/on/demandware.static/-/Library-Sites-RalphLauren_NA_Library/default/dw8cae53d0/rlmag/images/Magazine-Issues/2026/10-Oct/Oct-HP/POLO_NEWSPAPER_FALL_HOLIDAY2026.pdf' }
} as const;

export interface Look {
  id:string; no:string; season:Season; title:string; english:string; scene:SceneTag;
  edition:typeof editions[keyof typeof editions]; page:number; position:string;
  original:string; slugs:string[]; tip:string;
}

// 页码按 PDF 阅读器序号。左页、右页指原刊跨页中的位置。单品对应 WearWise 的男装示例。
export const looks:Look[] = [
  {
    id:'spring-1', no:'01', season:'春', title:'葡萄园晨光', english:'Vineyard Blue', scene:'朋友聚会',
    edition:editions.springSummer, page:35, position:'右页',
    original:'浅蓝工装夹克、褪色牛仔裤、白色便鞋',
    slugs:['tshirt-offwhite','jacket-denim','jeans-lightblue','sneakers-white'],
    tip:'深一度的水洗夹克敞开穿，露出米白领口。裤脚卷一道，让白鞋接住上身的亮色。'
  },
  {
    id:'spring-2', no:'02', season:'春', title:'西部公路', english:'Out West', scene:'约会',
    edition:editions.springSummer, page:50, position:'公路上',
    original:'短夹克、印花衬衫、浅色长裤、西部靴',
    slugs:['shirt-white','trench-khaki','pants-lightgrey','derby-brown'],
    tip:'把印花换成白衬衫，长风衣敞开露出腰线。棕色德比鞋沿用西部靴的暖调。'
  },
  {
    id:'summer-1', no:'03', season:'夏', title:'冲浪板旁', english:'Off Duty', scene:'朋友聚会',
    edition:editions.springSummer, page:12, position:'右页',
    original:'浅色图案 T 恤、宽松浅裤、白色便鞋',
    slugs:['tshirt-offwhite','pants-lightgrey','sneakers-white'],
    tip:'从米白到浅灰，三件单品的明度相近。把短袖前摆收进裤腰一点，留出鞋面。'
  },
  {
    id:'summer-2', no:'04', season:'夏', title:'午后车站', english:'On the Road', scene:'户外',
    edition:editions.springSummer, page:31, position:'左页',
    original:'蓝色短袖、条纹短裤、浅棕便鞋',
    slugs:['tshirt-offwhite','jeans-lightblue','loafers-black'],
    tip:'把蓝色从短袖移到水洗牛仔裤，短袖改穿米白。轻卷裤脚，露出乐福鞋的马衔扣，适合微凉的夏夜。'
  },
  {
    id:'autumn-1', no:'05', season:'秋', title:'庄园来信', english:'Country Tailoring', scene:'上班',
    edition:editions.fall, page:27, position:'右页',
    original:'粗花呢西装、浅色衬衫、同色西裤、棕色皮鞋',
    slugs:['shirt-white','blazer-navy','trousers-charcoal','loafers-black'],
    tip:'保留衬衫领和挺括的肩线。藏青西装搭深灰西裤，鞋面的一点金属光泽代替领带的装饰。'
  },
  {
    id:'autumn-2', no:'06', season:'秋', title:'港口靛蓝', english:'Harbour Blues', scene:'学习',
    edition:editions.fall, page:17, position:'右页',
    original:'靛蓝外套、蓝衬衫、深色长裤、棕色系带靴',
    slugs:['shirt-white','jacket-denim','jeans-lightblue','derby-brown'],
    tip:'用白衬衫隔开两层蓝，袖口略微露出。一双棕色系带鞋让整身牛仔多一点正式感。'
  },
  {
    id:'winter-1', no:'07', season:'冬', title:'城中的冬日', english:'A Winter Walk', scene:'约会',
    edition:editions.fall, page:30, position:'右页',
    original:'双排扣长大衣、衬衫领带、直筒长裤、皮鞋',
    slugs:['sweater-oatmeal','trench-khaki','trousers-charcoal','derby-brown'],
    tip:'用长风衣保留大衣的纵向线条，圆领针织替代衬衫领带。适合暖冬，严寒时请换成保暖大衣。'
  },
  {
    id:'winter-2', no:'08', season:'冬', title:'雪线之下', english:'Alpine Weekend', scene:'朋友聚会',
    edition:editions.holiday, page:17, position:'左页下排橙色造型',
    original:'橙色羽绒服、米色抓绒衣、迷彩长裤、徒步靴',
    slugs:['sweater-oatmeal','jacket-denim','jeans-lightblue','derby-brown'],
    tip:'取抓绒的浅色与靴子的暖棕，改用燕麦针织和短夹克叠穿。这套适合暖气室内，雪地仍需羽绒服和防滑靴。'
  }
];

export const magazine = [
  {title:'Summer White', subtitle:'夏日白色', url:'https://www.ralphlauren.com/rlmag/ralph-lauren-summer-white-men.html?ab=en_US_rlmag_rlmag_men_2024_article38'},
  {title:'The Blueprint', subtitle:'蓝色搭配', url:'https://www.ralphlauren.com/rlmag/ralph-lauren-blue-trend.html?ab=en_US_rlmag_ralph-lauren-blue-trend'},
  {title:'Cold Comfort', subtitle:'冬季外套', url:'https://www.ralphlauren.com/rlmag/ralph-lauren-mens-outerwear.html?ab=en_US_rlmag_rlmag_men_2024_article63'}
];

export function piecesFor(look:Look) {
  return look.slugs.map(slug => DEMO_CATALOG.find(item=>item.slug===slug)!);
}
const family = (color:string) => color.match(/蓝|青|白|灰|黑|棕|绿|红|卡其|米|燕麦|黄/)?.[0] ?? color;

// 用款式与色系共同筛选，不能只因材质和厚薄相近就把背心当衬衫、拖鞋当皮鞋。
const shapes:Record<string,RegExp> = {
  'shirt-white':/衬衣|衬衫|牛津纺|牛津布|oxford shirt/i,
  'tshirt-offwhite':/T\s*(?:恤|桖|[- ]?shirt)|短袖圆领|圆领短袖/i,
  'sweater-oatmeal':/套头衫|针织|毛衣|羊绒衫|羊毛衫|sweater/i,
  'blazer-navy':/西装|西服|单西|blazer/i,
  'jacket-denim':/牛仔|丹宁|denim/i,
  'trench-khaki':/风衣|长大衣|trench/i,
  'trousers-charcoal':/西裤|西装裤|正装裤|羊毛长裤|dress pants/i,
  'jeans-lightblue':/牛仔|丹宁|jeans|denim/i,
  'pants-lightgrey':/休闲裤|直筒裤|卡其裤|斜纹裤|chino/i,
  'loafers-black':/乐福|便鞋|豆豆鞋|莫卡辛|loafers?/i,
  'derby-brown':/德比|牛津鞋|商务皮鞋|系带皮鞋|正装鞋|derby|oxford/i,
  'sneakers-white':/运动鞋|网球鞋|板鞋|小白鞋|帆布鞋|sneakers?/i
};

export function matchPiece(spec:DemoGarmentSpec, garments:Garment[]) {
  const annotated = garments.filter(g =>
    g.category===spec.category && isCandidate(g) &&
    shapes[spec.slug]?.test(g.name) && !/背心|无袖|吊带|凉鞋|棉拖|拖鞋|露趾|人字拖|沙滩鞋|骑行鞋|短裤|裙/.test(g.name)
  ).map(g=>{
    const same = g.name===spec.name && g.color===spec.color;
    const hue = g.color===spec.color ? 4 : family(g.color)===family(spec.color) ? 3 : 0;
    const warmth = g.warmth===spec.warmth ? 2 : 0;
    const extreme = (spec.warmth==='warm' && g.warmth==='light') || (spec.warmth==='light' && g.warmth==='warm');
    return { g, same, score:extreme || !hue ? 0 : same ? 100 : hue+warmth+(g.material===spec.material ? 1 : 0) };
  }).sort((a,b)=>b.score-a.score || a.g.id.localeCompare(b.g.id));
  return annotated[0]?.score>0 ? annotated[0] : undefined;
}
