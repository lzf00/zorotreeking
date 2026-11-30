/**
 * 转义：把外部数据（公司名、板块名、接口错误）当文本放进 HTML 的唯一入口。
 *
 * 第 235/236 轮：投资看板的区块改成"共享渲染器"后，markup 是字符串拼出来的。
 * 行情接口返回的名字是外部输入，不过这一层就直接 innerHTML 了 —— 所以统一从这里走。
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
