import { ModelError, type ModelAdapter } from "./model";
import { createGeminiAdapter } from "./gemini";

const ADAPTERS: Record<string, () => ModelAdapter> = {
  gemini: createGeminiAdapter,
};

export function getModelAdapter(): ModelAdapter {
  const provider = process.env.AI_PROVIDER || "gemini";
  const create = ADAPTERS[provider];
  if (!create) throw new ModelError(`Unknown AI_PROVIDER "${provider}".`);
  return create();
}
