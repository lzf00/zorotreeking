import { registerHooks } from "node:module";

const fakeModule = new URL("./task10-script-fakes.mjs", import.meta.url).href;
const target = process.env.TASK10_FAKE_TARGET;

// Replace only network/LLM dependencies. The entrypoint and all decision/write logic
// remain the production copies inside the temporary sandbox.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const parent = context.parentURL ?? "";
    const digestDependency = parent.endsWith("/scripts/digest-fetch.ts")
      && (specifier.startsWith("./digest-sources/") || specifier === "./lib/llm.ts");
    const translationDependency = parent.endsWith("/scripts/translate-digest.ts")
      && specifier === "./lib/llm.ts";
    if ((target === "digest" && digestDependency) || (target === "translate" && translationDependency)) {
      return { url: fakeModule, format: "module", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
