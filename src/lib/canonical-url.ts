/**
 * 规范化 URL，用于跨期比对：
 *   - 去掉 `utm_*` 等跟踪参数、锚点、末尾斜杠；
 *   - arXiv 的 abs/pdf/html 版本归一到 `/abs/<id>`；
 *   - Hugging Face 论文页去掉标题后缀，只留 `/papers/<id>`。
 */
export function canonicalUrl(input: string): string {
  if (!input) return "";
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return input.trim().replace(/[#/?].*$/, "").replace(/\/+$/, "");
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|ref|source|fbclid|gclid|spm)/i.test(key)) url.searchParams.delete(key);
  }

  const host = url.hostname.replace(/^www\./, "");
  let pathname = url.pathname.replace(/\/+$/, "");

  if (host === "arxiv.org") {
    const abs = /^\/(?:abs|pdf|html)\/(\d{4}\.\d{4,5})(?:v\d+)?/.exec(pathname);
    if (abs) return `https://arxiv.org/abs/${abs[1]}`;
  }
  if (host === "huggingface.co") {
    const paper = /^\/papers\/([^/]+)/.exec(pathname);
    if (paper) return `https://huggingface.co/papers/${paper[1]}`;
  }
  if (host === "openreview.net") {
    const id = url.searchParams.get("id");
    if (id) return `https://openreview.net/forum?id=${id}`;
  }

  pathname = pathname.replace(/\/index\.(html?|php)$/, "");
  const query = url.searchParams.toString();
  return `${url.protocol}//${host}${pathname}${query ? `?${query}` : ""}`;
}
