import { isOpaqueObject } from '@weiliang0121/capix-platform/inspection';
import { Callable, type ChildCallable } from '@weiliang0121/capix-structure';
import type { ToolResult } from '@weiliang0121/capix-model-provider';
import { catalogDigest, fields, type ToolCatalog } from './catalog.js';
import type { ToolMember } from './types.js';
import type { ToolByteBudgets } from './budget.js';
import type { ToolRequestContext } from './context.js';

export interface ToolEntry {
  readonly name: string;
  readonly position: number;
  readonly registration: ToolMember<ChildCallable>;
}
export type ToolSelection = { readonly kind: 'accepted'; readonly entry: ToolEntry; readonly input: unknown } | { readonly kind: 'rejected'; readonly result: ToolResult };

export function toolEntries(value: unknown, checkpoint: boolean, maxFeedbackBytes: number): readonly ToolEntry[] {
  const registrations = fields(value);
  const entries: ToolEntry[] = [];
  const seen = new Set<ChildCallable>();
  for (const [name, configuration] of Object.entries(registrations)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(name) || ['models', 'completion', '__proto__', 'constructor', 'prototype'].includes(name)) throw new TypeError('Invalid tool member name');
    const item = fields(configuration);
    if (Object.keys(item).some((key) => !['node', 'description', 'input', 'maxOutputBytes', 'maxFeedbackBytes', 'result'].includes(key))) throw new TypeError('Unknown tool member configuration');
    const node = item.node;
    if (isOpaqueObject(node) || !(node instanceof Callable) || (node.kind !== 'node' && node.kind !== 'group')) throw new TypeError('A tool member must be a Node or Group');
    if (seen.has(node)) throw new TypeError('Tool members require distinct structure identities');
    if (checkpoint && !node.checkpoint) throw new TypeError('Recoverable Tool requires checkpoint contracts on its members');
    // prepareToolCalls validates the declaration from this fixed registration.
    const { description, input } = item;
    const result = fields(item.result);
    if (Object.keys(result).some((key) => key !== 'succeeded' && key !== 'failed') || typeof result.succeeded !== 'function' || (result.failed !== undefined && typeof result.failed !== 'function')) throw new TypeError('A tool member requires a result mapping');
    const maxOutputBytes = item.maxOutputBytes;
    if (maxOutputBytes !== undefined && (typeof maxOutputBytes !== 'number' || !Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1 || maxOutputBytes > 8 * 1024 * 1024)) throw new RangeError('Invalid tool output byte limit');
    const feedbackBytes = item.maxFeedbackBytes;
    if (feedbackBytes !== undefined && (typeof feedbackBytes !== 'number' || !Number.isSafeInteger(feedbackBytes) || feedbackBytes < 1 || feedbackBytes > maxFeedbackBytes)) throw new RangeError('Invalid member feedback byte limit');
    const registration: ToolMember<ChildCallable> = Object.freeze({ node, description, input, ...(feedbackBytes === undefined ? {} : { maxFeedbackBytes: feedbackBytes as number }), ...(maxOutputBytes === undefined ? {} : { maxOutputBytes }), result: Object.freeze({ succeeded: result.succeeded.bind(item.result), ...(result.failed ? { failed: (result.failed as Function).bind(item.result) } : {}) }) }) as ToolMember<ChildCallable>;
    entries.push(Object.freeze({ name, position: entries.length + 1, registration }));
    seen.add(node);
  }
  return Object.freeze(entries);
}

// Preserve the preset's execution and recovery identity, independently of the reusable call catalog.
export function presetCatalog(catalog: ToolCatalog, entries: readonly ToolEntry[], execution: { readonly capacityPolicy?: 'fail' | 'defer'; readonly afterTools?: 'return'; readonly maxModelCalls: number; readonly waitMs: number; readonly budgets: ToolByteBudgets; readonly requestContext?: ToolRequestContext }): ToolCatalog {
  const digest = catalogDigest({ policyVersion: catalog.policyVersion, execution: { ...execution, ...(catalog.imageContext ? { imageContext: catalog.imageContext } : {}) }, tools: catalog.tools, members: entries.map(({ name, position, registration }) => ({ name, position, kind: registration.node.kind, maxOutputBytes: registration.maxOutputBytes ?? null, maxFeedbackBytes: registration.maxFeedbackBytes ?? execution.budgets.maxFeedbackBytes, checkpoint: registration.node.checkpoint ? { key: registration.node.checkpoint.key, version: registration.node.checkpoint.version } : null })) });
  return Object.freeze({ ...catalog, digest });
}
