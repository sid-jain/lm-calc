import { z } from 'zod';

export const ModelSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    displayName: z.string().min(1),
    developer: z.string().min(1),
    hfRepo: z.string().regex(/^[^/]+\/[^/]+$/),
    params: z.number().positive(),
    isMoE: z.boolean(),
    activeParams: z.number().positive().nullable(),
    arch: z.object({
      layers: z.number().int().positive(),
      attnHeads: z.number().int().positive(),
      kvHeads: z.number().int().positive(),
      headDim: z.number().int().positive(),
      hiddenSize: z.number().int().positive(),
      vocabSize: z.number().int().positive(),
      tiedEmbeddings: z.boolean(),
      maxContext: z.number().int().positive(),
      attentionType: z.enum(['full', 'gqa', 'mqa', 'mixed', 'mla', 'hybrid-linear', 'compressed']),
      slidingWindowSize: z.number().int().positive().nullable(),
      fullAttentionRatio: z.number().min(0).max(1).nullable(),
      kvLoraRank: z.number().int().positive().nullable(),
      fullKvHeads: z.number().int().positive().nullable().optional(),
      fullHeadDim: z.number().int().positive().nullable().optional(),
      compressRatios: z.array(z.number().int().nonnegative()).nullable().optional(),
      indexHeadDim: z.number().int().positive().nullable().optional(),
      indexedLayers: z.number().int().positive().nullable().optional(),
      kvSourceLayers: z.number().int().positive().nullable().optional(),
      qkRopeHeadDim: z.number().int().positive().nullable(),
    }),
  })
  .refine((m) => m.arch.kvHeads <= m.arch.attnHeads, 'kvHeads cannot exceed attnHeads')
  .refine(
    (m) =>
      m.arch.attentionType !== 'mixed' ||
      (m.arch.slidingWindowSize !== null && m.arch.fullAttentionRatio !== null),
    'mixed attention requires slidingWindowSize and fullAttentionRatio',
  )
  .refine(
    (m) => m.arch.attentionType !== 'hybrid-linear' || m.arch.fullAttentionRatio !== null,
    'hybrid-linear attention requires fullAttentionRatio',
  )
  .refine(
    (m) =>
      m.arch.attentionType !== 'mla' ||
      (m.arch.kvLoraRank !== null && m.arch.qkRopeHeadDim !== null),
    'mla attention requires kvLoraRank and qkRopeHeadDim',
  )
  .refine(
    (m) =>
      m.arch.attentionType !== 'compressed' ||
      (m.arch.compressRatios?.length === m.arch.layers && m.arch.slidingWindowSize !== null),
    'compressed attention requires one compressRatio per layer and slidingWindowSize',
  )
  .refine(
    (m) => !m.arch.indexedLayers || (m.arch.indexHeadDim ?? null) !== null,
    'indexedLayers requires indexHeadDim',
  )
  .refine(
    (m) =>
      (m.arch.indexedLayers ?? 0) <= m.arch.layers && (m.arch.kvSourceLayers ?? 0) <= m.arch.layers,
    'indexedLayers / kvSourceLayers cannot exceed layers',
  )
  .refine((m) => !m.isMoE || m.activeParams !== null, 'MoE models require activeParams')
  .refine(
    (m) => m.isMoE || m.activeParams === null,
    'activeParams is only meaningful for MoE models',
  )
  .refine(
    (m) => m.activeParams === null || m.activeParams <= m.params,
    'activeParams cannot exceed params',
  );

// Ids key URL state (charts series) and fixtures, so two repos deriving the same id would
// silently alias each other.
export const ModelsSchema = z
  .array(ModelSchema)
  .refine((ms) => new Set(ms.map((m) => m.id)).size === ms.length, 'model ids must be unique');
