import { utf8ByteLength } from '@weiliang0121/capix-platform/bytes';
import { createSha256 } from '@weiliang0121/capix-platform/hash';
import { isOpaqueObject } from '@weiliang0121/capix-platform/inspection';
import { equalData } from '@weiliang0121/capix-platform/equal';
import { z } from 'zod';
import { requireModelImageContext, type ModelImageContext } from '@weiliang0121/capix-model-exchanges';
import { cloneCheckpointValue } from '@weiliang0121/capix-checkpoint';
import { readModelToolArguments, requireModelRequest, type ToolResult, type ModelToolCall, type ModelTool, type JsonObject } from '@weiliang0121/capix-model-provider';

export interface ToolCatalog {
  readonly tools: readonly ModelTool[];
  readonly digest: string;
  readonly policyVersion: string;
  readonly imageContext?: ModelImageContext;
}

/** Read configuration without executing getters. Nodes and schema behavior remain capabilities. */
export function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || isOpaqueObject(value) || Object.getOwnPropertySymbols(value).length) throw new TypeError('Tool configuration must contain data properties');
  const result: Record<string, unknown> = Object.create(null);
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (!descriptor.enumerable || !('value' in descriptor)) throw new TypeError('Tool configuration must contain enumerable data properties');
    result[key] = descriptor.value;
  }
  return result;
}

function canonical(value: unknown): string {
  if (Object.is(value, -0)) return '-0';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
    .join(',')}}`;
}
function freeze<Value>(value: Value): Value {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function catalogDigest(basis: Record<string, unknown>): string {
  const fixed = cloneCheckpointValue({ formatVersion: 1, precheckVersion: 5, ...basis });
  return createSha256().update(canonical(fixed)).digestHex();
}

/** Only the model-facing part of a member. No Node or result mapping is required. */
export interface ToolCallDefinition<Input = unknown> {
  readonly description: string;
  readonly input: z.ZodType<Input>;
}
type Definitions = Readonly<Record<string, ToolCallDefinition>>;
export interface ToolCallConfiguration<Tools extends Definitions = Definitions> {
  readonly tools: Tools;
  readonly policyVersion: string;
  readonly imageContext?: ModelImageContext;
}

type RejectedToolCall = { readonly kind: 'rejected'; readonly result: ToolResult };
type AcceptedToolCall<Tools extends Definitions> = {
  [Name in keyof Tools & (string | number)]: { readonly kind: 'accepted'; readonly name: `${Name}`; readonly input: z.output<Tools[Name]['input']> };
}[keyof Tools & (string | number)];
export type ToolCallSelection<Tools extends Definitions = Definitions> = (Tools extends Definitions ? AcceptedToolCall<Tools> : never) | RejectedToolCall;
export interface PreparedToolCalls<Tools extends Definitions = Definitions> {
  readonly catalog: ToolCatalog;
  readonly checkToolCall: (call: ModelToolCall) => ToolCallSelection<Tools>;
}

/** Project and check the same declarations without registering, authorizing or running members. */
export function prepareToolCalls<const Tools extends Definitions>(configuration: ToolCallConfiguration<Tools>): PreparedToolCalls<Tools> {
  const options = fields(configuration);
  if (Object.keys(options).some((key) => !['tools', 'policyVersion', 'imageContext'].includes(key))) throw new TypeError('Unknown Tool Call configuration field');
  const { policyVersion } = options;
  if (typeof policyVersion !== 'string' || !policyVersion.trim() || policyVersion.length > 512) throw new TypeError('Tool requires an explicit policyVersion');
  const imageContext = options.imageContext === undefined ? undefined : requireModelImageContext(options.imageContext);
  const declarations = Object.entries(fields(options.tools));
  if (!declarations.length || declarations.length > 32) throw new RangeError('Tool requires between 1 and 32 members');
  const checks = new Map<string, { input: z.ZodType; parameters: JsonObject }>();
  const tools = Object.freeze(
    declarations.map(([name, declaration]) => {
      const item = fields(declaration);
      const description = item.description;
      const schema = item.input as z.ZodType;
      if (typeof description !== 'string' || !description.trim()) throw new TypeError('A tool member requires a description');
      if (!schema || isOpaqueObject(schema) || typeof schema.parse !== 'function') throw new TypeError('A tool member requires an input schema');
      const { $schema, ...json } = z.toJSONSchema(schema, { target: 'draft-7' });
      const parameters: JsonObject = freeze(z.record(z.string(), z.json()).parse(json));
      checks.set(name, { input: schema, parameters });
      return Object.freeze({ name, description, parameters });
    }),
  );
  // Provider validates wire names. Group slots have additional restrictions in the preset.
  requireModelRequest({ messages: [{ role: 'user', content: '' }], tools });
  const basis = { policyVersion, ...(imageContext ? { imageContext } : {}), tools };
  const catalog = Object.freeze({ ...basis, digest: catalogDigest({ ...basis, scope: 'tool-calls' }) });
  function checkToolCall(call: ModelToolCall): ToolCallSelection<Tools> {
    const name = call.name;
    const check = checks.get(name);
    if (!check) return reject('UNKNOWN_TOOL', 'Requested tool is not registered.');
    let input: unknown;
    try {
      input = readModelToolArguments(call);
    } catch {
      return reject('INVALID_ARGUMENTS', 'Tool arguments must be valid JSON.');
    }
    try {
      const captured = cloneCheckpointValue(input);
      const parsed = check.input.parse(captured);
      if (!equalData(parsed, captured)) throw new TypeError('Tool input schema must preserve the fixed model arguments');
      return { kind: 'accepted', name, input: parsed } as ToolCallSelection<Tools>;
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      return reject('INVALID_ARGUMENTS', 'Tool arguments do not match the registered schema.', schemaIssues(error, check.parameters));
    }
  }
  return Object.freeze({ catalog, checkToolCall });
}
// Only catalog-declared field names and static diagnostic vocabulary may reach the model.
// Zod messages, values, union details and record/unrecognized keys are intentionally unused.
function schemaIssues(error: z.ZodError, schema: JsonObject) {
  const reasons = new Set(['invalid_type', 'too_big', 'too_small', 'invalid_format', 'not_multiple_of', 'unrecognized_keys', 'invalid_union', 'invalid_key', 'invalid_element', 'invalid_value', 'custom']);
  const expectedTypes = new Set(['string', 'number', 'boolean', 'object', 'array', 'null', 'integer']);
  const issues = error.issues.slice(0, 6).map((issue) => {
    const path: string[] = [];
    let current: unknown = schema;
    for (const segment of issue.path.slice(0, 4)) {
      if (!current || typeof current !== 'object' || Array.isArray(current)) break;
      const node = current as Record<string, unknown>;
      if (typeof segment === 'string' && segment.length <= 64 && node.properties && typeof node.properties === 'object' && Object.hasOwn(node.properties, segment)) {
        path.push(segment);
        current = (node.properties as Record<string, unknown>)[segment];
      } else if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0 && node.type === 'array' && node.items && !Array.isArray(node.items)) {
        path.push('*');
        current = node.items;
      } else break;
    }
    const expected = issue.code === 'invalid_type' && expectedTypes.has(issue.expected) ? issue.expected : undefined;
    return { path, ...(path.length < issue.path.length ? { pathTruncated: true } : {}), reason: reasons.has(issue.code) ? issue.code : 'invalid_value', ...(expected ? { expected } : {}) };
  });
  while (utf8ByteLength(JSON.stringify({ issues, truncated: error.issues.length > issues.length })) > 2048) issues.pop();
  return { issues, truncated: error.issues.length > issues.length };
}
function reject(code: string, message: string, details?: ReturnType<typeof schemaIssues>): RejectedToolCall {
  return { kind: 'rejected', result: { status: 'error', content: [{ kind: 'text', text: JSON.stringify({ code, message, stage: 'preflight', executed: false, ...details }) }] } };
}
