import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

for (const name of ["refresh-us-macro.yml", "deploy.yml"]) {
  test(`${name} 用 porcelain 检查未跟踪记录并显式暂存目录`, async () => {
    const text = await read(`.github/workflows/${name}`);
    assert.match(text, /git status --porcelain -- src\/data\/us-market-latest\.json src\/data\/us-market-watch\//);
    assert.doesNotMatch(text, /git add src\/data\/us-market-latest\.json src\/data\/us-market-watch\//, "目录尚不存在时这条命令会直接失败");
    assert.match(text, /git add src\/data\/us-market-latest\.json/);
    assert.match(text, /if \[ -n "\$\(git status --porcelain -- src\/data\/us-market-watch\/\)" \]; then\s+git add -A -- src\/data\/us-market-watch\//, "只有归档确有变化时才暂存该路径");
    assert.match(text, /git clean -f -- src\/data\/us-market-watch\//);
    assert.doesNotMatch(text, /git clean -fd/);
  });

  test(`${name} 首次归档尚未被 Git 跟踪时也能安全回滚`, async () => {
    const text = await read(`.github/workflows/${name}`);
    assert.doesNotMatch(text, /git checkout -- src\/data\/us-market-latest\.json src\/data\/us-market-watch\//);
    assert.match(text, /git checkout -- src\/data\/us-market-latest\.json/);
    assert.match(text, /if \[ -n "\$\(git ls-files -- src\/data\/us-market-watch\/\)" \]; then\s+git checkout -- src\/data\/us-market-watch\//);
  });
}

test("部署中的行情提交失败不能继续打印刷新成功或额外触发部署", async () => {
  const text = await read(".github/workflows/deploy.yml");
  assert.match(text, /if ! git commit -m "data: refresh us market snapshot"; then\s+echo "::warning::[^"]+"\s+exit 0\s+fi/);
});

for (const name of ["fetch-us-quotes.mjs", "fetch-us-macro.mjs"]) {
  test(`${name} 在 latest 成功写盘后重建同日记录`, async () => {
    const text = await read(`scripts/${name}`);
    const latestWrite = text.indexOf("writeFileSync(DATA_FILE");
    const watchWrite = text.indexOf("writeUsMarketWatch(ROOT, next);", latestWrite);
    assert.ok(latestWrite >= 0);
    assert.ok(watchWrite > latestWrite, "每日记录必须在 latest 写盘之后生成");
    assert.match(text, /import \{ writeUsMarketWatch \} from "\.\/lib\/us-market-watch\.mjs";/);
    assert.match(text, /writeUsMarketWatch\(ROOT, next, \{ dryRun: true \}\)/);
  });
}
