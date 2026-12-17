import type { CallableInput, CallableOutput, Stable } from '@weiliang0121/capix-contracts';
import type { ChildCallable } from '@weiliang0121/capix-structure';
import type { ModelRequest, ToolResult } from '@weiliang0121/capix-model-provider';
import type { z } from 'zod';
import type { ExchangePrefix, ModelImageContext } from '@weiliang0121/capix-model-exchanges';
import type { ToolByteBudgets } from './budget.js';
import type { ToolCapacityBoundary, ToolRequestContext } from './context.js';

/** Member policy, not another callable or a registration lifetime. */
export interface ToolMember<Member extends ChildCallable> {
  readonly node: Member;
  readonly description: string;
  readonly input: z.ZodType<CallableInput<NoInfer<Member>>>;
  /** Enforce this inside the member before its own checkpoint; Tool checks the return too. */
  readonly maxOutputBytes?: number;
  /** Complete feedback JSON, including call ID; defaults to budgets.maxFeedbackBytes. */
  readonly maxFeedbackBytes?: number;
  readonly result: {
    /** Pure mapping: recovery may recompute it before the parent acceptance is saved. */
    readonly succeeded: (value: Stable<CallableOutput<NoInfer<Member>>>) => ToolResult | Promise<ToolResult>;
    readonly failed?: (failure: unknown) => ToolResult | Promise<ToolResult>;
  };
}

export type ToolMembers<Definitions extends Readonly<Record<string, ChildCallable>>> = { readonly [Name in keyof Definitions]: ToolMember<Definitions[Name]> };
export type ToolBaseRequest = Omit<ModelRequest, 'tools' | 'exchanges' | 'trailingMessages'>;
export interface ToolInput {
  readonly request: ToolBaseRequest;
}
/** A closed exchange is evidence of feedback completeness, not a final answer or a resume token. */
export interface ToolHandoff {
  readonly kind: 'tools-closed';
  readonly prefix: ExchangePrefix;
  /** Present only for a framework capacity deferral. The reference is the final closed revision. */
  readonly capacity?: ToolCapacityBoundary;
}
export type ToolOutput<AfterTools extends 'continue' | 'return'> = string | (AfterTools extends 'return' ? ToolHandoff : never);

export interface ToolConfiguration<Definitions extends Readonly<Record<string, ChildCallable>>, AfterTools extends 'continue' | 'return' = 'continue'> {
  readonly tools: ToolMembers<Definitions>;
  /** Return a closed prefix to the parent after the first tool batch. Defaults to continuing the model loop. */
  readonly afterTools?: AfterTools;
  /** Versions refinements, result mappings and the author's execution policy. */
  readonly policyVersion: string;
  /** Fixed projection of tool images in each model request; base user images are retained. */
  readonly imageContext?: ModelImageContext;
  /** Enable one bounded host-selected text fragment, replaced for each request. */
  readonly requestContext?: ToolRequestContext;
  /** Defer pending calls only when a framework request reservation exceeds capacity. */
  readonly capacityPolicy?: 'fail' | 'defer';
  readonly checkpoint?: boolean;
  /** Per-invocation model call fuse. Defaults to 1000; must be a positive safe integer. */
  readonly maxModelCalls?: number;
  readonly waitMs?: number;
  readonly budgets?: Partial<ToolByteBudgets>;
}
