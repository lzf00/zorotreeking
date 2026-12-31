import { aiModels } from "@/lib/ai-section-items";

const SITE = "https://www.zorotreeking.online";
const CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=604800";

export function GET() {
  const contentDate = aiModels.map((model) => model.verifiedAt).sort().at(-1) ?? null;
  const payload = {
    schema_version: 1,
    content_date: contentDate,
    language: "zh-CN",
    license: {
      name: "All rights reserved",
      url: `${SITE}/terms/`,
      note: "转载文章请联系站长并保留原文链接；第三方内容权利归原权利人。",
    },
    source_url: `${SITE}/ai/models`,
    cache: {
      max_age_seconds: 3600,
      stale_while_revalidate_seconds: 86400,
      stale_if_error_seconds: 604800,
    },
    degradation: {
      strategy: "static-last-known-good",
      runtime_upstream: false,
    },
    models: aiModels,
  };

  return new Response(JSON.stringify(payload, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": CACHE_CONTROL,
    },
  });
}
