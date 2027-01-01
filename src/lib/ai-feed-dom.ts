import type { FeedRecord } from "@/lib/ai-feed-search";

export type FeedItemOptions = {
  lang: "zh" | "en";
  topicLabel?: string;
};

/** DOM counterpart of AiFeedItem. All external data is assigned as text, never HTML. */
export function createFeedItem(item: FeedRecord, options: FeedItemOptions): HTMLLIElement {
  const { lang, topicLabel } = options;
  const zh = lang === "zh";
  const row = document.createElement("li");
  row.className = "ai-feed-item";
  row.dataset.id = item.id;
  row.dataset.topic = item.topic;
  row.dataset.read = "false";

  const rail = document.createElement("div");
  rail.className = "ai-feed-rail";
  rail.setAttribute("aria-hidden", "true");
  const railTime = document.createElement("time");
  railTime.dateTime = item.date;
  railTime.textContent = item.date;
  const node = document.createElement("span");
  node.className = "ai-feed-rail__node";
  rail.append(railTime, node);

  const article = document.createElement("article");
  article.className = "ai-feed-card";
  const meta = document.createElement("div");
  meta.className = "ai-feed-meta";
  const source = document.createElement("span");
  source.className = "ai-item-source";
  source.textContent = item.source;
  meta.append(source);

  if (item.band === "must") {
    const score = document.createElement("span");
    score.className = "ai-feed-score";
    score.textContent = `${zh ? "精选" : "Featured"} · ${item.score}`;
    meta.append(score);
  }

  const bookmarkSlot = document.createElement("span");
  bookmarkSlot.className = "ai-feed-bookmark";
  bookmarkSlot.setAttribute("data-ai-bookmark-slot", "");
  const bookmark = document.createElement("button");
  bookmark.hidden = true;
  bookmark.type = "button";
  bookmark.setAttribute("data-ai-bookmark", "");
  bookmark.setAttribute("aria-pressed", "false");
  bookmark.className = "ai-bookmark-button";
  bookmark.textContent = zh ? "收藏" : "Save";
  bookmarkSlot.append(bookmark);
  meta.append(bookmarkSlot);

  const link = document.createElement("a");
  link.className = "ai-feed-title";
  link.href = item.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = zh ? item.title : (item.titleEn ?? "");
  article.append(meta, link);

  const summary = zh ? item.summary : item.summaryEn;
  if (summary) {
    const paragraph = document.createElement("p");
    paragraph.className = "ai-feed-summary";
    paragraph.textContent = summary;
    article.append(paragraph);
  }

  const details = document.createElement("div");
  details.className = "ai-feed-details";
  const time = document.createElement("time");
  time.dateTime = item.date;
  time.textContent = item.date;
  details.append(time);

  const base = zh ? "/ai" : "/en/ai";
  if (item.topic) {
    const topic = document.createElement("a");
    topic.className = "ai-feed-topic";
    topic.href = `${base}/topic/${encodeURIComponent(item.topic)}/`;
    topic.textContent = topicLabel || item.topic;
    details.append(topic);
  }
  const digest = document.createElement("a");
  digest.href = `${base}/digest-${encodeURIComponent(item.digest)}/`;
  digest.textContent = zh ? "本期日报" : "Digest";
  details.append(digest);
  article.append(details);
  row.append(rail, article);
  return row;
}
