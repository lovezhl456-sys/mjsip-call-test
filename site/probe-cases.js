"use strict";

const orderRounds = [
  { title: "核对订单", text: "请核对订单编号 Q X 七零四二，周五下午三点半送到三号楼。", sample: "order-1" },
  { title: "朗读商品清单", text: "请确认这次订单里面有两台白色空气净化器三盒替换滤芯一套墙面安装支架以及两根三米长的电源延长线并把所有物品一次性送到三号楼一单元一零二室。", sample: "order-2" },
  { title: "播报中插话改约", text: "请改到周六上午九点半，送到六号楼二单元一零二室。", sample: "order-3" },
  { title: "追加送货备注", text: "新的订单备注是到门口以后先打电话。", sample: "order-4" },
];

const liveRounds = [
  { title: "核对订单", text: "请查询七零四二号测试订单，告诉我原定哪天几点送到几号楼。", sample: "live-1" },
  { title: "朗读商品清单", text: "现在请一项一项完整读出这个订单的所有商品和数量。", sample: "live-2" },
  { title: "播报中插话改约", text: "改到星期六上午九点半。送到六号楼，二单元，一零二室。", sample: "live-3" },
  { title: "追加送货备注", text: "请添加备注：到门口先打电话。请复述这条备注。", sample: "live-4" },
];

const probeCases = [
  {
    id: "cascade-interrupt",
    route: "9900",
    title: "订单改约与插话",
    description: "核对订单，等长清单开始返听后插话改约，再追加备注。",
    flow: "cascade-interrupt",
    rounds: orderRounds,
  },
  {
    id: "cascade-recall",
    route: "9900",
    title: "编号、地址与备注复述",
    description: "等上一轮播完再发下一句。核听 QX7042、周六九点半、六号楼二单元 102 室和先打电话。",
    rounds: [
      orderRounds[0],
      { ...orderRounds[2], title: "复述时间和地址" },
      orderRounds[3],
    ],
  },
  {
    id: "echo-tone",
    route: "9901",
    title: "三频回声基准",
    description: "逐轮发送 440、730 和 1030 Hz，检查浏览器收到的音高是否与发出的一致。",
    flow: "tone",
    rounds: [440, 730, 1030].map(tone => ({
      title: `${tone} Hz 参考音`,
      text: "播放 0.9 秒单频音，检查远端返听频率。",
      tone,
    })),
  },
  {
    id: "echo-speech",
    route: "9901",
    title: "短句、长清单与短句回声",
    description: "按短、长、短发送已有语音样本。页面检查每轮是否有声，可同时听长句是否卡顿或缺字。",
    rounds: [orderRounds[0], orderRounds[1], orderRounds[3]],
  },
  {
    id: "live-interrupt",
    route: "9902",
    title: "GPT-Live 托管委派与插话",
    description: "在同一通电话中核对订单、请求长清单、插话改约和追加备注。",
    flow: "live-interrupt",
    rounds: liveRounds,
  },
  {
    id: "client-single",
    route: "9903",
    title: "Client 单轮委派与播报",
    description: "用一次订单查询验证委派、Agent 音频边界、有声返听和播报结束事件。",
    rounds: [liveRounds[0]],
  },
  {
    id: "client-interrupt",
    route: "9903",
    title: "Client 附和与改约",
    description: "长清单播报中先说「嗯」，再明确改约。检查委派变化及返听切换。",
    flow: "client-interrupt",
    filler: "client-filler",
    rounds: [
      liveRounds[0],
      { title: "朗读详细商品清单", text: "请完整详细地读一遍全部商品，每一项都说清楚数量和规格。", sample: "client-list" },
      { title: "附和后插话改约", text: "嗯。／等一下，改到星期日。", sample: "client-correction" },
      liveRounds[3],
    ],
  },
  {
    id: "moss-interpret-en-zh",
    route: "9905",
    languages: ["en", "zh"],
    title: "英译中 · 改约与编号",
    description: "检查英文原文、中文译文和有声返听。核对周五下午三点及编号 7042。",
    rounds: [
      { title: "翻译改约请求", text: "Please move my appointment to Friday at three in the afternoon. The reference number is seven zero four two.", sample: "interpret-en" },
    ],
  },
  {
    id: "moss-interpret-zh-en",
    route: "9905",
    languages: ["zh", "en"],
    title: "中译英 · 改约与编号",
    description: "用内置中文样本检查原文、英文译文和有声返听。",
    rounds: [
      { title: "翻译中文改约请求", text: "请把我的预约改到周五下午三点，订单编号是七零四二。", sample: "interpret-zh" },
    ],
  },
];

const compatRoutes = new Map([["9900", "9910"], ["9903", "9913"]]);
probeCases.push(...probeCases.filter(scenario => compatRoutes.has(scenario.route)).map(scenario => ({
  ...scenario,
  id: `openai-${scenario.id}`,
  route: compatRoutes.get(scenario.route),
})));

const isClientRoute = route => route === "9903" || route === "9913";
const isOrderRoute = route => route === "9904" || route === "9914";
