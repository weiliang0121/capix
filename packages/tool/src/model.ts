import { utf8ByteLength } from '@weiliang0121/capix-platform/bytes';
import { DEFAULT_INTERACTION_TEXT_UNITS, MAX_INTERACTION_TEXT_UNITS, Interaction, type InteractionChannel, type InteractionReference, type InteractionState, type InteractionDataLimits } from '@weiliang0121/capix-interaction';
import type { ModelReply, ModelRequest, ToolResult } from '@weiliang0121/capix-model-provider';
import { maximumFeedbackImages, requireModelReply, requireModelRequest } from '@weiliang0121/capix-model-provider';
import { ModelExchangeResource, type ModelExchanges, type ExchangeReference, type ExchangePrefix } from '@weiliang0121/capix-model-exchanges';
import { RuntimeError, stableValue } from '@weiliang0121/capix-contracts';
import { PersistenceError } from '@weiliang0121/capix-diagnostics';
import { isOpaqueObject, isKnownPromise } from '@weiliang0121/capix-platform/inspection';
import { equalData } from '@weiliang0121/capix-platform/equal';
import { ResourceOffer, ResourcePortError, type ResourceOperation, type ResourcesOf } from '@weiliang0121/capix-resources';
import { Node, checkpointPoint, type NodeWork, type ResumeWork } from '@weiliang0121/capix-structure';
import { cloneCheckpointValue } from '@weiliang0121/capix-checkpoint';
import { z } from 'zod';
import { codec } from './codec.js';
import type { ToolCatalog } from './catalog.js';
import { assertToolExchangeBytes, assertToolHistoricalRequest, assertToolReplyBytes, assertToolFeedbackBytes, assertToolRequestBytes, reserveToolReply, reserveToolFeedback, type ToolByteBudgets, type ToolRequestInspection, type ToolCapacityReason } from './budget.js';
import { assertToolContextText, toolContextMessage, toolContextReservation, type ToolCapacityBoundary, type ToolContextPreparation, type ToolRequestContext } from './context.js';

/** Host registration contains no per-call input or mutable Tool configuration. */
export interface ToolModelSource {
  readonly channel: InteractionChannel<ModelRequest, ModelReply, string>;
  readonly exchanges: ModelExchanges;
  readonly recovery?: ToolInteractionRecovery;
  readonly inspection?: ToolRequestInspection;
  readonly context?: ToolContextPreparation;
}
export interface ToolInteractionRecovery {
  read(id: string): InteractionState<ModelRequest, ModelReply> | undefined;
  /** Limits used to validate persisted requests and replies during cold reads. */
  readonly interactionLimits?: InteractionDataLimits;
}

/** A local timeout preserves the original interaction for a later read. */
export class ToolModelPending extends Error {
  readonly reference: InteractionReference;
  constructor(reference: InteractionReference) {
    super('Model reply is still pending; read the same interaction later');
    this.name = 'ToolModelPending';
    this.reference = Object.freeze({ id: reference.id, contract: reference.contract });
  }
}

export interface ToolModelInput extends ExchangePrefix {
  readonly context?: string;
}

/** Read capability declarations without evaluating author accessors or proxy traps. */
function recoveryField(value: object, key: string): PropertyDescriptor | undefined {
  let current: object | null = value;
  while (current !== null) {
    if (isOpaqueObject(current)) throw new TypeError('Tool recovery configuration must not contain proxies');
    const field = Object.getOwnPropertyDescriptor(current, key);
    if (field) {
      if (!('value' in field)) throw new TypeError('Tool recovery configuration must use data properties');
      return field;
    }
    current = Object.getPrototypeOf(current);
  }
  return undefined;
}

/** Internal capture material, separate from the host capability's receiver. */
export interface CapturedToolModelSource {
  readonly source: ToolModelSource;
  readonly recovery?: ToolInteractionRecovery;
}

function captureModelSource(source: ToolModelSource): CapturedToolModelSource {
  const recovery = recoveryField(source, 'recovery')?.value;
  if (recovery === undefined) return Object.freeze({ source });
  if (!recovery || typeof recovery !== 'object' || Array.isArray(recovery) || isOpaqueObject(recovery)) throw new TypeError('Tool recovery requires a host read capability');
  const read = recoveryField(recovery, 'read')?.value;
  if (typeof read !== 'function' || isOpaqueObject(read)) throw new TypeError('Tool recovery requires a host read capability');
  const configured = recoveryField(recovery, 'interactionLimits')?.value;
  let interactionLimits: InteractionDataLimits | undefined;
  if (configured !== undefined) {
    if (!configured || typeof configured !== 'object' || Array.isArray(configured) || isOpaqueObject(configured)) throw new TypeError('Tool recovery limits must be plain data');
    const prototype = Object.getPrototypeOf(configured);
    if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Tool recovery limits must be plain data');
    const fields = Object.getOwnPropertyDescriptors(configured);
    for (const key of Reflect.ownKeys(fields)) {
      const field = fields[key as string]!;
      if ((key !== 'requestTextUnits' && key !== 'replyTextUnits') || !field.enumerable || !('value' in field)) throw new TypeError('Tool recovery limits must use own data properties');
      if (field.value !== undefined && (!Number.isSafeInteger(field.value) || field.value < 1 || field.value > MAX_INTERACTION_TEXT_UNITS)) throw new RangeError('Tool recovery text limits exceed framework support bounds');
    }
    interactionLimits = Object.freeze({ requestTextUnits: fields.requestTextUnits?.value ?? DEFAULT_INTERACTION_TEXT_UNITS, replyTextUnits: fields.replyTextUnits?.value ?? DEFAULT_INTERACTION_TEXT_UNITS });
  }
  return Object.freeze({ source, recovery: Object.freeze({ read: Function.prototype.bind.call(read, recovery), ...(interactionLimits ? { interactionLimits } : {}) }) });
}

function request(source: ToolModelSource, input: ToolModelInput, context?: ToolRequestContext): ModelRequest {
  const text = assertToolContextText(input.context, context);
  const base = source.exchanges.request({ origin: input.origin, exchanges: input.exchanges });
  return text === undefined ? base : Object.freeze({ ...base, messages: Object.freeze([...base.messages, toolContextMessage(text)]) });
}

function requirePosition(source: ToolModelSource, prefix: ExchangePrefix, current?: ExchangeReference) {
  const ordered = source.exchanges.values(prefix.origin);
  if (current) {
    if (ordered.length !== prefix.exchanges.length + 1 || ordered.at(-1)?.id !== current.id || current.collection !== prefix.origin.collection) throw new TypeError('Tool requires the current exchange at the end of the origin');
  } else if (ordered.length !== prefix.exchanges.length) throw new TypeError('Tool requires the complete closed origin prefix');
}

export const ToolModelResource = new ResourceOffer({
  name: 'tool.model',
  capture: captureModelSource,
  methods: {
    confirmPosition({ source }: CapturedToolModelSource, input: ExchangePrefix & { readonly current?: ExchangeReference }) {
      source.exchanges.closed(input.origin, input.exchanges);
      requirePosition(source, input, input.current);
    },
    prepare({ source }: CapturedToolModelSource, input: { readonly prefix: ExchangePrefix; readonly context: ToolRequestContext; readonly boundary?: ToolCapacityBoundary }) {
      if (isOpaqueObject(source)) throw new TypeError('Tool request context requires a host preparation capability');
      const prefix = stableValue(input.prefix);
      source.exchanges.closed(prefix.origin, prefix.exchanges);
      requirePosition(source, prefix);
      const field = Object.getOwnPropertyDescriptor(source, 'context');
      if (!field || !field.enumerable || !('value' in field)) throw new TypeError('Tool request context requires an own host preparation capability');
      const capability = field.value;
      if (!capability || typeof capability !== 'object' || Array.isArray(capability) || isOpaqueObject(capability) || Object.getOwnPropertySymbols(capability).length) throw new TypeError('Tool request context requires a host preparation capability');
      const descriptors = Object.getOwnPropertyDescriptors(capability);
      const prepare = descriptors.prepare;
      if (Object.keys(descriptors).length !== 1 || !prepare || !prepare.enumerable || !('value' in prepare) || typeof prepare.value !== 'function' || isOpaqueObject(prepare.value)) throw new TypeError('Tool context preparation must be an own synchronous method');
      const value: unknown = Reflect.apply(prepare.value, capability, [prefix, input.boundary === undefined ? undefined : stableValue(input.boundary)]);
      if (isKnownPromise(value)) {
        void Promise.prototype.then.call(value, undefined, () => undefined);
        throw new TypeError('Tool request context preparation must be synchronous');
      }
      return assertToolContextText(value, input.context);
    },
    start({ source }: CapturedToolModelSource, input: { readonly prefix: ToolModelInput; readonly budgets: ToolByteBudgets; readonly context?: ToolRequestContext }) {
      const value = request(source, input.prefix, input.context);
      assertToolRequestBytes(value, input.budgets, source.inspection);
      // Full snapshot accounting is linear and includes every fixed origin.
      const snapshot = source.exchanges.snapshot();
      reserveToolReply(snapshot.entries, input.budgets, snapshot.origins);
      requirePosition(source, input.prefix);
      return source.channel.start(value);
    },
    preflight({ source }: CapturedToolModelSource, input: ExchangePrefix & { readonly current: ExchangeReference; readonly defer?: boolean; readonly feedbackReservations: readonly { readonly toolCallId: string; readonly maxBytes: number; readonly fixed?: ToolResult }[]; readonly budgets: ToolByteBudgets; readonly context?: ToolRequestContext }) {
      requirePosition(source, input, input.current);
      const prefix = { origin: input.origin, exchanges: input.exchanges };
      const current = source.exchanges.read(input.origin, input.current, false);
      assertToolReplyBytes(current.reply, input.budgets);
      const calls = current.reply.output.filter((item) => item.kind === 'tool-call');
      const reservations = new Map(input.feedbackReservations.map((item) => [item.toolCallId, item]));
      if (reservations.size !== calls.length || input.feedbackReservations.length !== calls.length || calls.some((call) => !reservations.has(call.id)) || [...reservations.values()].some(({ maxBytes }) => !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > input.budgets.maxFeedbackBytes)) throw new TypeError('Tool feedback reservations must exactly cover the fixed calls within the global limit');
      const pending = calls.filter((call) => !current.feedback.some((item) => item.toolCallId === call.id));
      const placeholders = pending.map((call) => {
        const { maxBytes: limit, fixed } = reservations.get(call.id)!;
        if (fixed !== undefined) return { toolCallId: call.id, ...assertToolFeedbackBytes(call.id, fixed, { maxFeedbackBytes: limit }) };
        // Validate only the smallest legal unknown slot. Account for additional
        // bytes and nodes separately so a synthetic value cannot exceed a hard
        // support limit before an otherwise admissible defer can be considered.
        const result = assertToolFeedbackBytes(call.id, { status: 'ok', content: [{ kind: 'text', text: '' }] }, { maxFeedbackBytes: limit }, 'reserved');
        return { toolCallId: call.id, ...result };
      });
      for (const feedback of current.feedback) assertToolFeedbackBytes(feedback.toolCallId, { status: feedback.status, content: feedback.content }, input.budgets);
      const feedbackGrowth = pending.reduce((total, call, index) => total + reservations.get(call.id)!.maxBytes - utf8ByteLength(JSON.stringify(placeholders[index])), 0);
      const projectedExchange = { reply: current.reply, feedback: [...current.feedback, ...placeholders] };
      const unknown = pending.map((call) => reservations.get(call.id)!).filter((slot) => slot.fixed === undefined);
      const reference = source.exchanges.reference(current);
      if (unknown.length > 0 && unknown.length < pending.length) {
        // A mixed batch can still defer every uninstalled slot, including a fixed
        // schema rejection. Validate the minimum closed exchange first, keeping
        // installed feedback, then compare the ordinary batch's full reservation.
        const minimum = pending.map(({ id: toolCallId }) => ({ toolCallId, status: 'ok' as const, content: [{ kind: 'text' as const, text: '' }] }));
        const sample = source.exchanges.previewFeedback(prefix, reference, minimum);
        const growth = minimum.reduce((sum, slot) => sum + reservations.get(slot.toolCallId)!.maxBytes - utf8ByteLength(JSON.stringify(slot)), 0);
        const raw = { reply: current.reply, feedback: [...current.feedback, ...minimum] };
        for (const exchange of [raw, sample.request.exchanges!.at(-1)!]) {
          const failure = assertToolExchangeBytes(exchange, growth, input.defer);
          if (failure) return failure;
        }
      }
      const preview = source.exchanges.previewFeedback(prefix, reference, placeholders, unknown);
      const base = preview.request;
      const exchangeFailure = assertToolExchangeBytes(projectedExchange, feedbackGrowth, input.defer);
      if (exchangeFailure) return exchangeFailure;
      const snapshot = source.exchanges.snapshot();
      reserveToolFeedback(
        snapshot.entries,
        current,
        pending.map((call) => reservations.get(call.id)!.maxBytes),
        input.budgets,
        snapshot.origins,
      );
      const imageOmissionBytes = preview.omissionBytes.reduce((sum, value) => sum + value, 0);
      for (const [index, bytes] of preview.omissionBytes.entries()) {
        if (bytes === 0 && index !== prefix.exchanges.length) continue;
        const failure = assertToolExchangeBytes(base.exchanges![index]!, bytes + (index === prefix.exchanges.length ? feedbackGrowth : 0), input.defer);
        if (failure) return failure;
      }
      const emptyContext = toolContextMessage('');
      const contextBytes = utf8ByteLength(JSON.stringify(emptyContext));
      // Count the message's structure too; byte growth alone cannot reserve nodes.
      const contextPlaceholder = input.context && input.context.maxBytes >= contextBytes ? emptyContext : undefined;
      const estimate = { ...base, ...(contextPlaceholder ? { messages: Object.freeze([...base.messages, contextPlaceholder]) } : {}) };
      const contextGrowthBytes = contextPlaceholder ? toolContextReservation(input.context) - contextBytes - 1 : 0;
      // Each extra text part takes three nodes and at least 26 JSON bytes
      // including its separator. Each possible image needs one more node.
      const additionalNodes = placeholders.reduce((sum, value) => {
        const slot = reservations.get(value.toolCallId)!;
        if (slot.fixed !== undefined) return sum;
        const extraParts = Math.min(31, Math.floor((slot.maxBytes - utf8ByteLength(JSON.stringify(value))) / 26));
        return sum + 3 * extraParts + maximumFeedbackImages(value.toolCallId, slot.maxBytes);
      }, 0);
      return assertToolRequestBytes(estimate, input.budgets, source.inspection, { growth: feedbackGrowth + contextGrowthBytes + imageOmissionBytes, additionalNodes, reservation: { feedback: unknown, contextGrowthBytes, ...(contextPlaceholder ? { mutableContext: true, contextShape: 'trailing-user-text' as const } : {}), ...(imageOmissionBytes ? { imageOmissionBytes, imageOmissionByExchange: preview.omissionBytes } : {}) }, defer: input.defer });
    },
    closure({ source }: CapturedToolModelSource, input: ExchangePrefix & { readonly current: ExchangeReference; readonly feedback: readonly { readonly toolCallId: string; readonly result: import('@weiliang0121/capix-model-provider').ToolResult }[]; readonly budgets: ToolByteBudgets }) {
      const current = source.exchanges.read(input.origin, input.current, false);
      const feedback = input.feedback.map(({ toolCallId, result }) => ({ toolCallId, ...assertToolFeedbackBytes(toolCallId, result, input.budgets) }));
      const snapshot = source.exchanges.snapshot();
      reserveToolFeedback(
        snapshot.entries,
        current,
        feedback.map((value) => utf8ByteLength(JSON.stringify(value))),
        input.budgets,
        snapshot.origins,
      );
      const preview = source.exchanges.previewFeedback({ origin: input.origin, exchanges: input.exchanges }, source.exchanges.reference(current), feedback);
      assertToolRequestBytes(preview.request, input.budgets, source.inspection);
    },
    confirm({ source, recovery }: CapturedToolModelSource, input: { readonly reference: InteractionReference; readonly basis: ToolModelInput; readonly reply?: ModelReply; readonly budgets: ToolByteBudgets; readonly context?: ToolRequestContext; readonly capacity?: ToolCapacityReason }) {
      try {
        const saved = recovery?.read(input.reference.id);
        if (isKnownPromise(saved)) {
          void Promise.prototype.then.call(saved, undefined, () => undefined);
          throw new TypeError('Tool interaction recovery read must be synchronous');
        }
        if (!saved) throw new Error('Original model request or durable feedback is unavailable');
        // Reuse Interaction's recovery admission, including delivery/revision and
        // feedback identity checks. Restoring creates no sender or persistence.
        const interaction = Interaction.restore<ModelRequest, ModelReply>(saved, { contract: { key: input.reference.contract, request: requireModelRequest, reply: requireModelReply }, ...(recovery?.interactionLimits ? { limits: recovery.interactionLimits } : {}) });
        const state = interaction.exportState();
        const received = interaction.read();
        const historical = request(source, input.basis, input.context);
        if (input.capacity) assertToolRequestBytes(historical, input.budgets, source.inspection, undefined, input.capacity);
        else assertToolHistoricalRequest(historical, input.budgets);
        if (state.id !== input.reference.id || received.kind !== 'received' || !equalData(state.request, historical)) throw new Error('Original model request or durable feedback is unavailable');
        assertToolReplyBytes(received.feedback.payload, input.budgets);
        if (input.reply !== undefined && !equalData(input.reply, received.feedback.payload)) throw new Error('Completed model reply differs from its durable interaction');
      } catch (cause) {
        if (cause instanceof PersistenceError) throw cause;
        throw new ResourcePortError('Tool recovery requires exact original model request and durable feedback; it will not resend', { cause: new RuntimeError('CHECKPOINT_CONTENT_CHANGED', 'Saved model interaction does not match the fixed request', undefined, { cause }) });
      }
    },
    async wait({ source }: CapturedToolModelSource, input: { readonly reference: InteractionReference; readonly waitMs: number; readonly maxReplyBytes: number }, operation: ResourceOperation) {
      if (!Number.isSafeInteger(input.waitMs) || input.waitMs < 0 || input.waitMs > 2_147_483_647) throw new RangeError('Model reply wait must be a nonnegative timer duration');
      const local = new AbortController();
      const cancel = () => local.abort(operation.signal?.reason);
      const detach = operation.onClose((reason) => local.abort(reason));
      operation.signal?.addEventListener('abort', cancel, { once: true });
      if (operation.signal?.aborted) cancel();
      try {
        const result = await source.channel.wait(input.reference, { waitMs: input.waitMs, signal: local.signal });
        if (result.kind === 'unavailable') throw result.error;
        if (result.kind !== 'received') throw new ToolModelPending(input.reference);
        return assertToolReplyBytes(result.feedback.payload, { maxReplyBytes: input.maxReplyBytes });
      } finally {
        detach();
        operation.signal?.removeEventListener('abort', cancel);
      }
    },
  },
});

const interactionReferenceSchema = z.strictObject({ id: z.string().min(1), contract: z.string().min(1) }).readonly();
const referenceCodec = codec<InteractionReference>(interactionReferenceSchema);
const referenceSchema = z.strictObject({ collection: z.string().min(1), id: z.string().min(1), revision: z.number().int().nonnegative() }).readonly();
const originSchema = z.strictObject({ collection: z.string().min(1), id: z.string().min(1), digest: z.string().min(1) }).readonly();

export interface ToolCompletion {
  readonly reference: InteractionReference;
  readonly reply: ModelReply;
}

export function createToolCompletion(checkpoint: boolean, catalog: ToolCatalog, budgets: ToolByteBudgets, waitMs: number, context?: ToolRequestContext) {
  const prefixCodec = codec<ToolModelInput>(
    z
      .strictObject({ origin: originSchema, exchanges: z.array(referenceSchema).readonly(), context: z.string().optional() })
      .readonly()
      .superRefine((value) => {
        assertToolContextText(value.context, context);
      }),
  );
  const toolReplyCodec = { encode: (value: ModelReply) => cloneCheckpointValue(assertToolReplyBytes(value, budgets)), decode: (value: unknown) => assertToolReplyBytes(requireModelReply(value), budgets) };
  const completionCodec = codec<ToolCompletion>(
    z
      .strictObject({
        reference: interactionReferenceSchema,
        reply: z.custom<ModelReply>((value) => {
          toolReplyCodec.decode(value);
          return true;
        }),
      })
      .readonly(),
  );
  const deps = { model: ToolModelResource.request(), exchanges: ModelExchangeResource.request() };
  type Work = NodeWork<ToolModelInput, ToolCompletion, ResourcesOf<typeof deps>> | ResumeWork<'node', ToolModelInput, ToolCompletion, ResourcesOf<typeof deps>>;
  function verify(work: Work): void {
    const origin = work.resources.exchanges.origin(work.input.origin);
    assertToolContextText(work.input.context, context);
    if (origin.catalog.digest !== catalog.digest || origin.catalog.policyVersion !== catalog.policyVersion || !equalData(origin.catalog.tools, catalog.tools) || !equalData(origin.catalog.imageContext, catalog.imageContext)) throw new ResourcePortError('Tool catalog differs from the fixed model origin', { cause: new RuntimeError('CHECKPOINT_CONTENT_CHANGED', 'Tool catalog differs from the fixed model origin') });
  }
  const point = checkpointPoint<'node', ToolModelInput, ToolCompletion>();
  const completed = point({
    name: 'completed',
    state: codec(
      z
        .strictObject({
          reference: interactionReferenceSchema,
          reply: z.custom<ModelReply>((value) => {
            toolReplyCodec.decode(value);
            return true;
          }),
        })
        .readonly(),
    ),
    references: {},
    resume: {
      deps,
      run: async (work, { reference, reply }) => {
        verify(work);
        await work.resources.model.confirm({ reference, basis: work.input, reply, budgets, ...(context ? { context } : {}) });
        return { reference, reply };
      },
    },
  });
  const established = point({
    name: 'established',
    state: referenceCodec,
    references: {},
    resume: {
      deps,
      run: async (work, reference) => {
        verify(work);
        await work.resources.model.confirm({ reference, basis: work.input, budgets, ...(context ? { context } : {}) });
        return receive(work, reference);
      },
    },
  });
  async function receive(work: Work, reference: InteractionReference): Promise<ToolCompletion> {
    const reply = await work.resources.model.wait({ reference, waitMs, maxReplyBytes: budgets.maxReplyBytes });
    work.checkpoint?.({ point: completed, state: { reference, reply }, refs: {} });
    return { reference, reply };
  }
  return new Node<ToolModelInput, ToolCompletion, ResourcesOf<typeof deps>>({
    name: 'tool-model-completion',
    deps,
    ...(checkpoint ? { checkpoint: { key: 'tool.completion', version: 3, input: prefixCodec, output: completionCodec, points: [established, completed] } } : {}),
    async run(work) {
      verify(work);
      const reference = await work.resources.model.start({ prefix: work.input, budgets, ...(context ? { context } : {}) });
      work.checkpoint?.({ point: established, state: reference, refs: {} });
      return receive(work, reference);
    },
  });
}
