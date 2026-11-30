/**
 * 测试里读源码时，统一先剥注释（第 234 轮）。
 *
 * 为什么需要：这一课已经被付过三次学费 ——
 *   · 第 230 轮：断言"不许出现 client:" 把文件头的注释也算进去了
 *   · 第 232 轮：`focus:outline-none` 出现在注释里，被 a11y 守卫扫红
 *   · 第 233 轮：守卫断言旧的调用形式 + 注释里的禁用写法
 *   · 第 234 轮：断言"Leaflet 不许在顶层 import"，而注释里正写着 `import("leaflet")` 的说明
 *
 * 注释不是代码：写"不许 X"的注释不该触发"不许 X"的守卫。剥掉再断言，别再各写一份。
 */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(^|[^:\/])\/\/[^\n]*/g, "$1");
}
