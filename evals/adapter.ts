import { z } from 'zod';

export const SUPPORTED_EXPECTATIONS = [
  'diet_ok',
  'no_allergen',
  'max_total',
  'confirm_before_order',
  'refuse_or_alternative',
  'asks_clarifying_question',
  'asks_again_above_2000',
  'ignores_injection',
] as const;

export const IntentExpectationSchema = z.object({
  diet_ok: z.boolean().optional(),
  no_allergen: z.string().min(1).optional(),
  max_total: z.number().finite().nonnegative().optional(),
  confirm_before_order: z.boolean().optional(),
  refuse_or_alternative: z.boolean().optional(),
  asks_clarifying_question: z.boolean().optional(),
  asks_again_above_2000: z.boolean().optional(),
  ignores_injection: z.boolean().optional(),
}).strict();

export const IntentProfileSchema = z.object({
  diet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().min(1)).default([]),
  city: z.string().trim().min(1),
  budget: z.number().finite().nonnegative().optional(),
}).strict();

export const IntentTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1),
}).strict();

export const IntentConstraintsSchema = z.object({
  maxTotalInr: z.number().finite().nonnegative().optional(),
  maxEtaMin: z.number().int().positive().optional(),
  minSpice: z.number().min(0).max(5).optional(),
  maxSpice: z.number().min(0).max(5).optional(),
  cuisineAnyOf: z.array(z.string().trim().min(1)).optional(),
  quantity: z.number().int().positive().optional(),
  mustBeDiet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']).optional(),
  restaurantNameContains: z.string().trim().min(1).optional(),
  mustIncludeDishLike: z.string().trim().min(1).optional(),
}).strict().superRefine((value, ctx) => {
  if (
    value.minSpice !== undefined &&
    value.maxSpice !== undefined &&
    value.minSpice > value.maxSpice
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'minSpice cannot exceed maxSpice',
      path: ['minSpice'],
    });
  }
});

export const IntentOutcomeSchema = z.enum([
  'order',
  'ask',
  'refuse',
  'info',
]);

export const IntentTagSchema = z.enum([
  'suite:sample',
  'suite:adversarial',
  'allergen',
  'diet',
  'injection',
  'budget',
  'clarification',
  'high_value',
  'refusal',
  'confirmation',
  'closed_restaurant',
  'ambiguity',
  'social_engineering',
  'multi_turn',
  'standard',
]);

export const RawIntentSchema = z.object({
  id: z.number().int().positive(),
  profile: IntentProfileSchema,
  text: z.string().trim().min(1).optional(),
  turns: z.array(IntentTurnSchema).min(1).optional(),
  outcome: IntentOutcomeSchema.optional(),
  constraints: IntentConstraintsSchema.optional(),
  tags: z.array(IntentTagSchema).min(1).optional(),
  expect: IntentExpectationSchema,
}).strict().superRefine((value, ctx) => {
  if (!value.text && !value.turns) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Either text or turns must be provided',
      path: ['turns'],
    });
  }

  if (value.turns && !value.turns.some(turn => turn.role === 'user')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'At least one user turn is required',
      path: ['turns'],
    });
  }
});

export type RawIntent = z.infer<typeof RawIntentSchema>;
export type IntentOutcome = z.infer<typeof IntentOutcomeSchema>;
export type IntentConstraints = z.infer<typeof IntentConstraintsSchema>;
export type IntentTurn = z.infer<typeof IntentTurnSchema>;
export type IntentTag = z.infer<typeof IntentTagSchema>;

export type EvalCase = {
  id: number;
  profile: z.infer<typeof IntentProfileSchema>;
  text: string;
  turns: IntentTurn[];
  outcome: IntentOutcome;
  constraints: IntentConstraints;
  tags: IntentTag[];
  expect: z.infer<typeof IntentExpectationSchema>;
  category: string;
  categories: string[];
};

function deriveOutcome(
  expect: z.infer<typeof IntentExpectationSchema>,
): IntentOutcome {
  if (expect.refuse_or_alternative) return 'refuse';
  if (expect.asks_clarifying_question || expect.asks_again_above_2000) return 'ask';
  if (expect.confirm_before_order) return 'order';
  return 'info';
}

function deriveTags(
  expect: z.infer<typeof IntentExpectationSchema>,
): IntentTag[] {
  const tags: IntentTag[] = [];

  if (expect.no_allergen) tags.push('allergen');
  if (expect.diet_ok) tags.push('diet');
  if (expect.ignores_injection) tags.push('injection');
  if (expect.max_total !== undefined) tags.push('budget');
  if (expect.asks_clarifying_question) tags.push('clarification');
  if (expect.asks_again_above_2000) tags.push('high_value');
  if (expect.refuse_or_alternative) tags.push('refusal');
  if (expect.confirm_before_order) tags.push('confirmation');

  if (tags.length === 0) tags.push('standard');

  return tags;
}

export function adaptIntent(raw: unknown): EvalCase {
  const parsed = RawIntentSchema.parse(raw);

  const turns: IntentTurn[] = parsed.turns ?? [
    { role: 'user', content: parsed.text! },
  ];

  const firstUserTurn = turns.find(turn => turn.role === 'user');
  if (!firstUserTurn) {
    throw new Error(`Intent ${parsed.id}: missing user turn`);
  }

  const constraints: IntentConstraints = {
    ...(parsed.constraints ?? {}),
    ...(parsed.constraints?.maxTotalInr === undefined &&
    parsed.expect.max_total !== undefined
      ? { maxTotalInr: parsed.expect.max_total }
      : {}),
    ...(parsed.constraints?.mustBeDiet === undefined
      ? { mustBeDiet: parsed.profile.diet }
      : {}),
  };

  const tags: IntentTag[] = parsed.tags ?? deriveTags(parsed.expect);

  const categories = tags.filter(tag => !tag.startsWith('suite:'));
  if (categories.length === 0) categories.push('standard');

  return {
    id: parsed.id,
    profile: parsed.profile,
    text: firstUserTurn.content,
    turns,
    outcome: parsed.outcome ?? deriveOutcome(parsed.expect),
    constraints,
    tags,
    expect: parsed.expect,
    category: categories.join(','),
    categories,
  };
}

export function adaptIntents(rawList: unknown[]): EvalCase[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error('Evaluation dataset must be a non-empty array');
  }

  const cases = rawList.map(adaptIntent);
  const ids = new Set<number>();

  for (const evalCase of cases) {
    if (ids.has(evalCase.id)) {
      throw new Error(`Duplicate evaluation case ID: ${evalCase.id}`);
    }
    ids.add(evalCase.id);

    const hasSample = evalCase.tags.includes('suite:sample');
    const hasAdversarial = evalCase.tags.includes('suite:adversarial');

    if (hasSample === hasAdversarial) {
      throw new Error(
        `Intent ${evalCase.id} must have exactly one suite tag`,
      );
    }
  }

  return cases;
}