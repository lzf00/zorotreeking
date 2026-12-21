export function localizeWeeklyEnglish(markdown: string): string {
  return markdown
    .replace(/\]\(\/(ai|invest)\//g, "](/en/$1/")
    .split("\n")
    .map((line) => line.includes("market-recap-") ? line.replace(/ · (?:原创|Original)/g, "") : line)
    .join("\n");
}
