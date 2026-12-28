import document from "@/data/ai-events.json";

import type { AiEventsDocument } from "../../scripts/lib/ai-events";

export type { AiEvent, AiEventSource, AiEventsDocument } from "../../scripts/lib/ai-events";

export const aiEventsDocument = document as AiEventsDocument;
export const aiEvents = aiEventsDocument.events;
export const aiEventsMeta = aiEventsDocument.meta;
