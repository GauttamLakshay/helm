import { z } from 'zod';

export const webFormat = z.enum(['text', 'markdown', 'links']);
export const cardLimit = 40;
export const excerptLimit = 2400;
export const outputLimit = 32000;
const coordinate = z.number().min(-100000).max(100000);
const target = z.object({
  host: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
  model: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,127}$/),
});
export const canvasTask = z.object({
  prompt: z.string().trim().min(1).max(12000),
  target: target.nullable(),
  excerpt: z.string().max(excerptLimit),
});

const card = z.object({
  id: z.string().uuid(),
  kind: z.enum(['note', 'web', 'agent']),
  x: coordinate, y: coordinate,
  title: z.string().max(64),
  input: z.string().max(12000),
  source: z.string().uuid().nullable(),
  target: target.nullable(),
  format: webFormat,
  result: z.object({
    label: z.string().max(3000),
    text: z.string().max(outputLimit),
    clipped: z.boolean(),
  }).nullable(),
});
export const canvasBoard = z.object({
  x: coordinate, y: coordinate, zoom: z.number().min(0.25).max(1.5),
  cards: z.array(card).max(cardLimit),
}).refine(b => new Set(b.cards.map(c => c.id)).size === b.cards.length, 'Duplicate card.');

export type CanvasBoard = z.infer<typeof canvasBoard>;
export type CanvasCard = z.infer<typeof card>;
export type CanvasTask = z.infer<typeof canvasTask>;
export type WebFormat = z.infer<typeof webFormat>;

export function clipResult(label: string, text: string) {
  return {label, text: text.slice(0, outputLimit), clipped: text.length > outputLimit};
}

export function sourceText(card?: CanvasCard) {
  return (card?.kind === 'note' ? card.input : card?.result?.text ?? '').trim().slice(0, excerptLimit);
}
