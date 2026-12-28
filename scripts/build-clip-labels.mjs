// 在维护词表时离线生成固定的文本原型。浏览器只需图像编码器，无需再下载 64 MB 文本模型。
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';

const labels = [
  ['top','圆领 T 恤','a short sleeved crew neck t shirt','light'],
  ['top','背心','a sleeveless tank top','light'],
  ['top','Polo 衫','a short sleeve polo shirt with collar','light'],
  ['top','衬衫','a long sleeve collared button up dress shirt','light'],
  ['top','格纹衬衫','a plaid flannel shirt with buttons and collar','medium'],
  ['top','橄榄球衫','a rugby shirt with a striped polo collar and long sleeves','medium'],
  ['top','圆领 T 恤','a plain white t shirt with a round collar','light'],
  ['top','衬衣','a feminine blouse with buttons','light'],
  ['top','针织毛衣','a long sleeved knitted pullover sweater','medium'],
  ['top','针织开衫','a button front knit cardigan','medium'],
  ['top','连帽卫衣','a hoodie sweatshirt with hood','medium'],
  ['top','圆领卫衣','a cotton sweatshirt','medium'],
  ['top','高领毛衣','a knit turtleneck sweater','warm'],
  ['top','半拉链毛衣','a half zip sweater','medium'],
  ['top','圆领毛衣','a crewneck sweater with a graphic on the front','medium'],
  ['outerwear','西装外套','a tailored formal suit blazer jacket','medium'],
  ['outerwear','牛仔夹克','a denim trucker jean jacket','medium'],
  ['outerwear','皮夹克','a leather motorcycle jacket','medium'],
  ['outerwear','夹克','a casual bomber jacket','medium'],
  ['outerwear','绗缝夹克','a diamond quilted barn jacket with collar','warm'],
  ['outerwear','工装夹克','a casual canvas field jacket with pockets','medium'],
  ['outerwear','长大衣','a formal long wool overcoat','warm'],
  ['outerwear','风衣','a long belted trench coat','medium'],
  ['outerwear','呢大衣','a double breasted wool pea coat','warm'],
  ['outerwear','羽绒服','a puffy winter down jacket','warm'],
  ['outerwear','马甲','a sleeveless puffer vest','medium'],
  ['bottom','牛仔裤','a pair of blue denim jeans','medium'],
  ['bottom','长裤','a pair of straight leg trousers','medium'],
  ['bottom','西裤','a pair of formal dress pants','medium'],
  ['bottom','休闲裤','a pair of cotton chino pants','light'],
  ['bottom','运动裤','a pair of sweatpants joggers','medium'],
  ['bottom','短裤','a pair of shorts','light'],
  ['bottom','半身裙','a skirt','light'],
  ['bottom','紧身裤','a pair of yoga leggings','light'],
  ['dress','连衣裙','a one piece dress','unknown'],
  ['dress','无袖连衣裙','a sleeveless summer dress','light'],
  ['dress','长袖连衣裙','a long sleeve dress','medium'],
  ['shoes','运动鞋','a pair of lace up sneakers','medium'],
  ['shoes','乐福鞋','a pair of leather loafers','medium'],
  ['shoes','便鞋','a pair of slip on moccasin shoes without laces','medium'],
  ['shoes','徒步鞋','a hiking shoe','medium'],
  ['shoes','系带皮鞋','a pair of oxford derby dress shoes','medium'],
  ['shoes','短靴','a pair of ankle boots','warm'],
  ['shoes','长靴','a pair of tall boots','warm'],
  ['shoes','凉鞋','a pair of sandals','light'],
  ['shoes','高跟鞋','a pair of high heeled pumps','light'],
  ['shoes','平底鞋','a pair of ballet flats','light'],
  ['reject','非单件衣物','a person standing wearing a complete outfit','unknown'],
  ['reject','配件','a handbag or purse','unknown'],
  ['reject','帽子','a hat or cap','unknown'],
  ['reject','手表','a wrist watch','unknown'],
  ['reject','领带','a silk necktie','unknown'],
  ['reject','手套','a pair of leather gloves','unknown'],
  ['reject','茶杯','a ceramic coffee cup or mug','unknown'],
  ['reject','配饰','a scarf or handkerchief','unknown'],
  ['reject','皮带','a belt with a buckle','unknown'],
  ['reject','袜子','a pair of socks','unknown'],
  ['reject','其它物品','a household object','unknown'],
  ['reject','室内','a room with furniture','unknown'],
  ['reject','其他','a landscape or a building','unknown']
];
const input = process.argv[2];
if (!input) throw Error('请指定含 tokenizer.json 和 text_model_quantized.onnx 的目录');
async function verified(name,sha) {
  const data = await readFile(join(input,name));
  if (createHash('sha256').update(data).digest('hex') !== sha) throw Error(name+' 未通过校验');
  return data;
}
const tokenizer = JSON.parse(await verified('tokenizer.json','f7f3b7af117d467b58374797691a6438d3e6b9e9cef800dfd5dced7f697a90cd'));
const ranks = new Map(tokenizer.model.merges.map((m,i)=>[m,i]));
// 词表只含英文小写单词。严格执行 CLIP 的词尾标记与有序 BPE 合并。
function encode(word) {
  if (!/^[a-z]+$/.test(word)) throw Error('只允许英文小写单词 '+word);
  let symbols = [...word];
  symbols[symbols.length-1] += '</w>';
  while (symbols.length > 1) {
    let best = Infinity, key;
    for (let i=0;i<symbols.length-1;i++) {
      const pair = symbols[i]+' '+symbols[i+1];
      const rank = ranks.get(pair);
      if (rank < best) { best=rank; key=pair; }
    }
    if (!key) break;
    const next = [];
    for (let i=0;i<symbols.length;i++) {
      if (symbols[i]+' '+symbols[i+1] === key) { next.push(symbols[i]+symbols[i+1]); i++; }
      else next.push(symbols[i]);
    }
    symbols=next;
  }
  return symbols.map(token=>{
    const id=tokenizer.model.vocab[token];
    if (id === undefined) throw Error(token);
    return id;
  });
}
function unit(data) {
  const norm = Math.hypot(...data);
  if (!norm || !Number.isFinite(norm)) throw Error('无效向量');
  return Array.from(data,v=>v/norm);
}
ort.env.wasm.numThreads=1;
const model = await verified('text_model_quantized.onnx','73baab855d406190da9faa498cfedf65f15cf309f4cc7385b7b032e6d08e5c3a');
const session=await ort.InferenceSession.create(model,{executionProviders:['wasm']});
// 颜色和款式分别排序，避免增加颜色词后改变已有款式与拒识结果。
const palette = ['white','cream','light gray','khaki','tan','brown','black','dark gray','navy blue','blue','green','olive green','red','orange']
  .flatMap(color=>['shirt','sweater','coat','jacket','shoes','pants','clothing']
    .map(item=>[item,color,'a '+color+' '+item,'light']));
const records = [];
try {
  for (const [category,name,label,warmth] of [...labels,...palette]) {
    const sum=new Float32Array(512);
    const prompts = ['a photo of '+label, 'a product photo of '+label+' on a white background', 'a flat lay of '+label];
    for (const text of prompts) {
      const tokens=[49406,...text.split(' ').flatMap(encode),49407];
      const input_ids=new ort.Tensor('int64',BigInt64Array.from(tokens,BigInt),[1,tokens.length]);
      const {text_embeds}=await session.run({input_ids});
      unit(text_embeds.data).forEach((v,i)=>{sum[i]+=v;});
      text_embeds.dispose(); input_ids.dispose();
    }
    records.push({category,name,warmth,vector:unit(sum).map(v=>Math.round(v*32767))});
  }
} finally { await session.release(); }
await mkdir('public/models/clip',{recursive:true});
await writeFile('public/models/clip/labels-v1.json',JSON.stringify(records.slice(0,labels.length))+'\n');
const colors=records.slice(labels.length).map(({name,category,vector})=>({name,item:category,vector}));
await writeFile('public/models/clip/colors-v1.json',JSON.stringify(colors)+'\n');
console.log(labels.length+' 组款式与拒识向量，'+colors.length+' 组颜色向量');
