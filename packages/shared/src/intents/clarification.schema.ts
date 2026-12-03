import { z } from "zod";

export const CLARIFICATION_KINDS = [
  "ENTITY_SELECTION",
  "MISSING_PARAMETER",
  "AMBIGUOUS_OPERATION",
  "AMBIGUOUS_DATE",
  "UNSUPPORTED_COMBINATION",
  "PARTIAL_PERMISSION",
] as const;

export type ClarificationKind = (typeof CLARIFICATION_KINDS)[number];
export const clarificationKindSchema = z.enum(CLARIFICATION_KINDS);

export const clarificationOptionSchema = z
  .object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(200),
    detail: z.string().max(240).optional(),
  })
  .strict();

export type ClarificationOption = z.infer<typeof clarificationOptionSchema>;

export const clarificationQuestionSchema = z
  .object({
    id: z.string().min(1).max(80),
    kind: clarificationKindSchema,
    field: z.string().min(1).max(80),
    message: z.string().min(1).max(400),
    options: z.array(clarificationOptionSchema).max(20).optional(),
  })
  .strict();

export type ClarificationQuestion = z.infer<typeof clarificationQuestionSchema>;
