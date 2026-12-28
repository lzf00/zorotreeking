export type TravelGuide = {
  lang: "zh" | "en";
  slug: string;
  href: string;
  title: string;
  description: string;
  date: string;
  updated: string;
  location: string;
  days: number;
  distanceKm: number;
  travelMode: string;
  season: string;
  route: string[];
  destination: "lhasa" | "lanzhou" | "chengdu";
  destinationLabel: "拉萨" | "兰州" | "成都";
  scope: "complete" | "segment";
  scopeLabel: "完整行程" | "返程接驳段";
  status: "planning";
  relatedTo?: string;
  relatedLabel?: string;
  catalogLabel?: string;
};

export type TravelGuideFilters = {
  destination?: TravelGuide["destination"];
  scope?: TravelGuide["scope"];
};

export type TravelCatalogItem = {
  guide: TravelGuide;
  related: TravelGuide[];
};

/**
 * 旅行攻略索引。
 *
 * 新攻略可以使用 Astro 独立页面或 public/hike/travel/<slug>/index.html，
 * 再在这里登记元数据，即可进入徒步旅行板块、首页和 sitemap。
 */
export const travelGuides: TravelGuide[] = [
  {
    lang: "zh",
    slug: "chuanxi-loop-chengdu-2026",
    href: "/hike/travel/chuanxi-loop-chengdu-2026/",
    title: "秋色 · 川西自驾成都取还 2026",
    description: "10 月 2 日成都取车，经阿坝、久治、色达、甘孜、巴塘、稻城亚丁、新都桥和四姑娘山，11 日回成都，12 日返沪。",
    date: "2026-09-10",
    updated: "2026-09-10",
    location: "四川 · 青海果洛",
    days: 11,
    distanceKm: 2800,
    travelMode: "成都取车 · 成都还车",
    season: "2026 国庆",
    route: ["上海", "成都", "阿坝", "久治", "甘孜", "巴塘", "稻城", "新都桥", "四姑娘山", "成都", "上海"],
    destination: "chengdu",
    destinationLabel: "成都",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
  },
  {
    lang: "zh",
    slug: "ali-grand-loop-lhasa-return-2026",
    href: "/hike/travel/ali-grand-loop-lhasa-return-2026/",
    title: "闭环 · 阿里大环线拉萨取还 2026",
    description: "9 月 26 日拉萨取车，9 月 29 日住巴松顺康富氧看珠峰日落星空，全员 10 月 2 日到狮泉河，G317 经改则、色林措，10 月 4 日住班戈，5 日经纳木措回拉萨。",
    date: "2026-09-16",
    updated: "2026-09-18",
    location: "西藏 · 阿里大环线",
    days: 12,
    distanceKm: 4000,
    travelMode: "拉萨取车 · 拉萨还车",
    season: "2026 国庆",
    route: ["拉萨", "日喀则", "定日", "珠峰", "萨嘎", "塔钦", "札达", "狮泉河", "改则", "色林措", "班戈", "纳木措", "拉萨", "上海"],
    destination: "lhasa",
    destinationLabel: "拉萨",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
    catalogLabel: "当前执行",
  },
  {
    lang: "zh",
    slug: "ali-grand-loop-ali-permit-2026",
    href: "/hike/travel/ali-grand-loop-ali-permit-2026/",
    title: "绕证 · 阿里大环线不去珠峰 2026",
    description: "备用方案。检查站不放行时启用：只办阿里证，经拉孜、萨嘎进阿里，塔钦连住后穿札达土林，狮泉河连住可机动班公湖，G317 经改则、色林措、纳木措于 10 月 5 日回拉萨。",
    date: "2026-09-01",
    updated: "2026-09-16",
    location: "西藏 · 阿里大环线",
    days: 12,
    distanceKm: 3900,
    travelMode: "拉萨取车 · 拉萨还车",
    season: "2026 国庆",
    route: ["拉萨", "日喀则", "萨嘎", "塔钦", "札达土林", "狮泉河", "班公湖", "改则", "色林措", "班戈", "纳木措", "拉萨", "上海"],
    destination: "lhasa",
    destinationLabel: "拉萨",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
    relatedTo: "ali-grand-loop-lhasa-return-2026",
    relatedLabel: "定日不放行时的绕证备用",
  },
  {
    lang: "zh",
    slug: "ali-central-loop-nagqu-g317-chengdu-2026",
    href: "/hike/travel/ali-central-loop-nagqu-g317-chengdu-2026/",
    title: "北进 · 那曲沿 G317 自驾成都 2026",
    description: "那曲沿 G317 经昌都、德格和甘孜，在炉霍转 G227、G350，经道孚、丹巴、小金和汶川抄近成都；只有 10 月 4 日清晨离开那曲，才可能 7 日抵沪。",
    date: "2026-08-09",
    updated: "2026-08-09",
    location: "西藏 · 四川",
    days: 4,
    distanceKm: 1870,
    travelMode: "G317 / G350 · 成都还车",
    season: "2026 国庆",
    route: ["那曲", "索县", "巴青", "丁青", "昌都", "江达", "德格", "甘孜", "炉霍", "道孚", "丹巴", "小金", "汶川", "成都", "上海"],
    destination: "chengdu",
    destinationLabel: "成都",
    scope: "segment",
    scopeLabel: "返程接驳段",
    status: "planning",
  },
  {
    lang: "zh",
    slug: "ali-central-loop-nagqu-chengdu-2026",
    href: "/hike/travel/ali-central-loop-nagqu-chengdu-2026/",
    title: "穿湖 · 阿里中线至成都 2026",
    description: "狮泉河掉头经霍尔、亚热、仁多、措勤、文布南村到尼玛；抵达那曲后返回拉萨还车、转场成都，并在 10 月 7 日抵达上海。",
    date: "2026-08-09",
    updated: "2026-08-09",
    location: "西藏 · 四川",
    days: 12,
    distanceKm: 4300,
    travelMode: "拉萨取还 · 成都转场",
    season: "2026 国庆",
    route: ["拉萨", "日喀则", "萨嘎", "塔钦", "札达", "狮泉河", "霍尔", "亚热", "仁多", "措勤", "文布南村", "尼玛", "那曲", "拉萨", "成都", "上海"],
    destination: "chengdu",
    destinationLabel: "成都",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
  },
  {
    lang: "zh",
    slug: "ali-central-loop-lhasa-lanzhou-2026",
    href: "/hike/travel/ali-central-loop-lhasa-lanzhou-2026/",
    title: "穿湖 · 阿里中线至兰州 2026",
    description: "狮泉河掉头经霍尔、亚热、仁多、措勤与文布南村到尼玛，再由那曲、格尔木、西宁到兰州还车，10 月 7 日返沪。",
    date: "2026-08-09",
    updated: "2026-08-09",
    location: "西藏 · 青海 · 甘肃",
    days: 12,
    distanceKm: 5650,
    travelMode: "拉萨取车 · 兰州还车",
    season: "2026 国庆",
    route: ["拉萨", "日喀则", "萨嘎", "塔钦", "札达", "狮泉河", "霍尔", "亚热", "仁多", "措勤", "文布南村", "尼玛", "那曲", "格尔木", "西宁", "兰州", "上海"],
    destination: "lanzhou",
    destinationLabel: "兰州",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
  },
  {
    lang: "zh",
    slug: "ali-grand-loop-lhasa-lanzhou-2026",
    href: "/hike/travel/ali-grand-loop-lhasa-lanzhou-2026/",
    title: "向东 · 阿里大环线至兰州 2026",
    description: "9 月 26 日拉萨取车，穿越阿里南北线后经那曲、格尔木、西宁至兰州异地还车，高铁返回上海。",
    date: "2026-08-09",
    updated: "2026-08-09",
    location: "西藏 · 青海 · 甘肃",
    days: 12,
    distanceKm: 5300,
    travelMode: "拉萨取车 · 兰州还车",
    season: "2026 国庆",
    route: ["拉萨", "日喀则", "萨嘎", "塔钦", "札达", "狮泉河", "改则", "尼玛", "那曲", "格尔木", "西宁", "兰州", "上海"],
    destination: "lanzhou",
    destinationLabel: "兰州",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
  },
  {
    lang: "zh",
    slug: "ali-grand-loop-2026",
    href: "/hike/travel/ali-grand-loop-2026/",
    title: "向西 · 阿里大环线 2026",
    description: "上海出发，13 天穿越珠峰、冈底斯、札达土林与羌塘边缘的高原自驾路书。",
    date: "2026-08-04",
    updated: "2026-08-04",
    location: "西藏 · 阿里大环线",
    days: 13,
    distanceKm: 4000,
    travelMode: "拉萨落地四驱",
    season: "2026 国庆",
    route: ["拉萨", "珠峰", "萨嘎", "塔钦", "札达", "狮泉河", "改则", "尼玛", "班戈", "拉萨"],
    destination: "lhasa",
    destinationLabel: "拉萨",
    scope: "complete",
    scopeLabel: "完整行程",
    status: "planning",
    relatedTo: "ali-grand-loop-lhasa-return-2026",
    relatedLabel: "13 天原始版",
  },
];

export function getTravelGuides(lang: "zh" | "en", filters: TravelGuideFilters = {}) {
  return travelGuides
    .filter((guide) => guide.lang === lang)
    .filter((guide) => !filters.destination || guide.destination === filters.destination)
    .filter((guide) => !filters.scope || guide.scope === filters.scope)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function buildTravelGuideCatalog(
  guides: TravelGuide[],
  filters: TravelGuideFilters = {},
): TravelCatalogItem[] {
  const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));

  for (const guide of guides) {
    if (!guide.relatedTo) {
      if (guide.relatedLabel) throw new Error(`${guide.slug} 主路书不能单独填写 relatedLabel`);
      continue;
    }
    if (guide.relatedTo === guide.slug) throw new Error(`${guide.slug} 不能关联自身`);
    if (!guide.relatedLabel) throw new Error(`${guide.slug} 缺少 relatedLabel`);
    const primary = bySlug.get(guide.relatedTo);
    if (!primary) throw new Error(`${guide.slug} 找不到主路书 ${guide.relatedTo}`);
    if (primary.relatedTo) throw new Error(`${guide.slug} 不支持多级关联`);
    if (primary.lang !== guide.lang) throw new Error(`${guide.slug} 与主路书语言不一致`);
    if (primary.destination !== guide.destination) throw new Error(`${guide.slug} 与主路书终点不一致`);
    if (primary.scope !== guide.scope) throw new Error(`${guide.slug} 与主路书行程范围不一致`);
  }

  return guides
    .filter((guide) => !guide.relatedTo)
    .filter((guide) => !filters.destination || guide.destination === filters.destination)
    .filter((guide) => !filters.scope || guide.scope === filters.scope)
    .map((guide) => ({
      guide,
      related: guides.filter((candidate) => candidate.relatedTo === guide.slug),
    }));
}

export function getTravelGuideCatalog(
  lang: "zh" | "en",
  filters: TravelGuideFilters = {},
): TravelCatalogItem[] {
  return buildTravelGuideCatalog(getTravelGuides(lang), filters);
}
