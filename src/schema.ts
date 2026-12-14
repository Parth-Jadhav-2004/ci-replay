import { z } from "zod";

const id = z.int().positive();
const timestamp = z.iso.datetime({ offset: true });
const text = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+$/);
const sha = z.string().regex(/^[a-f0-9]{7,64}$/);
export const repoName = z
  .string()
  .regex(/^[\w.-]+\/[\w.-]+$/)
  .refine((r) => r.split("/").every((part) => !/^\.+$/.test(part)));
const job = z.object({
  id,
  name: text,
  status: text,
  conclusion: text.nullable(),
  startedAt: timestamp.nullable(),
  completedAt: timestamp.nullable(),
  setupFailure: z.boolean().optional(),
});
export const run = z.object({
  id,
  workflowId: id,
  workflow: text,
  attempt: id,
  event: text,
  sha,
  url: z
    .string()
    .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/),
  pr: id.nullable(),
  headSha: sha.nullable(),
  createdAt: timestamp,
  pushedAt: timestamp.nullable().optional(),
  attribution: z.enum(["agent", "human", "unknown"]).optional(),
  jobs: z.array(job),
});
export const pull = z.object({
  number: id,
  createdAt: timestamp,
  merged: z.boolean().nullable(),
  firstKnown: z.boolean(),
  complete: z.boolean(),
});
export const input = z
  .object({
    version: z.literal(1),
    repo: repoName,
    repoId: id,
    since: timestamp,
    until: timestamp,
    gaps: z.array(text),
    pulls: z.array(pull),
    runs: z.array(run),
  })
  .refine((x) => Date.parse(x.since) < Date.parse(x.until));
export type Scan = z.infer<typeof input>;
export type Run = z.infer<typeof run>;
export type Job = z.infer<typeof job>;
export const check = z.strictObject({
  id: z.string().regex(/^[\w-]+$/),
  workflow: text,
  job: text,
  paths: z.array(text).min(1),
  argv: z.array(text).min(1),
  timeoutSeconds: id.max(900),
  reason: text.optional(),
  evidence: z.array(text).optional(),
  reviewDate: z.iso.date().optional(),
});
export const config = z.strictObject({
  checks: z
    .array(check)
    .refine((xs) => new Set(xs.map((x) => x.id)).size === xs.length),
  minPushes: id.optional(),
  minPRs: id.optional(),
});
export type Config = z.infer<typeof config>;
export type Check = z.infer<typeof check>;
export const sample = z.object({
  id: text,
  at: timestamp,
  seconds: z.number().nonnegative(),
  passed: z.boolean(),
});
export type Sample = z.infer<typeof sample>;
export function parse<T>(
  schema: z.ZodType<T>,
  value: unknown,
  label: string,
): T {
  const r = schema.safeParse(value);
  if (!r.success)
    throw new Error(
      "Invalid " +
        label +
        " at " +
        (r.error.issues[0]?.path.join(".") || "root") +
        " (see bundled schema or reference).",
    );
  return r.data;
}
export function readJSON(raw: string): unknown {
  try {
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid JSON. Use a UTF-8 export or config.");
  }
}
