#!/usr/bin/env python3
import datetime, json, sys
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).resolve()))
from fetcher import build_report_en
from backfill_en_names import fix_headlines, fix_markdown
date, title = "2026-12-25", "测试财经要闻标题不应进入英文版"
snippet = "测试财经要闻摘要不应进入英文版，" * 3
data = {
  "source": "eastmoney_fallback", "indices": [], "sentiment": {}, "watchlist": [],
  "hot_stocks": [{"name": "新易盛", "code": "300502.SZ", "price": 161.8, "change_pct": -1.01},
                 {"name": "新未知公司", "code": "399999.SZ", "price": 11.04, "change_pct": 20.0, "is_limit_up": True}],
  "sectors": [{"emoji": "🔴", "name": "开发区", "change_pct": 3.38, "lead_stock": "高新发展"},
              {"emoji": "🔴", "name": "其它行业", "change_pct": 1.36, "lead_stock": "田中精机"}],
  "news": [{"title": title, "snippet": snippet, "date": date}],
}
_, generated = build_report_en([], prefetched=data, as_of=datetime.datetime(2026, 12, 25, 16, 30))
first, first_n = fix_markdown(generated); headline, headline_changed = fix_headlines(first, date)
second, second_n = fix_markdown(headline)
assert "Eoptolink Technology `300502.SZ`" in generated, "known hot stock not translated by build_report_en"
assert "Development Zones" in generated and "Other Industries" in generated
assert "Headlines come from Chinese financial feeds" in generated and title not in generated and snippet not in generated
assert "新未知公司" not in first and "`399999.SZ`" in first, "unknown coded stock must use code"
assert "高新发展" in first and "田中精机" in first, "lead_stock Chinese names must remain"
assert first_n == 1 and headline_changed is False and second_n == 0 and second == headline
print(json.dumps({"ok": True, "first": first_n, "second": second_n, "headline_changed": headline_changed}))
