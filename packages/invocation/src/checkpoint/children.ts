import { isEqual } from 'es-toolkit';
import type { CheckpointChild, CheckpointDelivery, CheckpointHead, CheckpointImage, CheckpointReference, InvocationCheckpointFrame } from '@weiliang0121/capix-checkpoint';
import { checkpointReferenceChild, cloneCheckpointHead, cloneCheckpointImage, cloneCheckpointValue } from '@weiliang0121/capix-checkpoint';
import { checkpointTarget } from './target.js';
import type { CheckpointBinding } from './work.js';
import type { InvocationContext } from '../context/context.js';
import type { InvocationChildren, InvocationChildBaseline } from '../invocation/children.js';
import type { InvocationRelation, InvocationTarget } from '../invocation/relation.js';
import type { InvocationReceptionBinding } from '../invocation/reception.js';
import { RuntimeErrorHelper } from '@weiliang0121/capix-diagnostics';
import { checkpointReceptionBinding, decodeCheckpointDiagnostic, decodeCheckpointReception, decodeCheckpointHandledReception } from './facts.js';
import { failureFact } from '../invocation/failure.js';
import type { CheckpointCodec } from '@weiliang0121/capix-contracts';
import { checkpointDataEqual, encodeCheckpointData } from './data.js';
import { InvocationCancelled } from '../invocation/cancellation.js';

type SavedChildInspection = { readonly child: CheckpointChild } & ({ readonly kind: 'failed' } | { readonly kind: 'reception-failed' } | { readonly kind: 'returned' } | { readonly kind: 'missing' } | { readonly kind: 'mismatch' } | { readonly kind: 'cancelled' } | { readonly kind: 'continuation'; readonly image: CheckpointImage } | { readonly kind: 'delivery'; readonly delivery: Extract<CheckpointDelivery, { status: 'succeeded' }> });

/** The child is always the original parent-owned fact. Delivery does not imply reception. */
export type CheckpointChildInspection = { readonly kind: 'invalid-parent' } | { readonly kind: 'invalid-reference' } | { readonly kind: 'invalid-head'; readonly child: CheckpointChild } | SavedChildInspection;

/** Inspect one exact relation without reading a store, decoding a value or installing a call. */
export function inspectCheckpointChild(parentImage: CheckpointImage, ref: CheckpointReference, childHead?: CheckpointHead): CheckpointChildInspection {
  let parent: CheckpointImage;
  try {
    parent = cloneCheckpointImage(parentImage);
  } catch {
    return Object.freeze({ kind: 'invalid-parent' });
  }
  let child: CheckpointChild;
  try {
    child = checkpointReferenceChild(cloneCheckpointValue(ref), parent.frame.children);
  } catch {
    return Object.freeze({ kind: 'invalid-reference' });
  }
  try {
    return Object.freeze(inspectSavedChild(child, childHead));
  } catch {
    return Object.freeze({ kind: 'invalid-head', child });
  }
}

/** Only a waiting relation needs child evidence. An open head still needs its own declaration check. */
function inspectSavedChild(child: CheckpointChild, value?: CheckpointHead): SavedChildInspection {
  if (child.state.kind === 'failed') return { kind: 'failed', child };
  if (child.state.kind === 'returned') return { kind: child.state.reception.kind === 'failed' ? 'reception-failed' : 'returned', child };
  if (value === undefined) return { kind: 'missing', child };
  const head = cloneCheckpointHead(value);
  if (!isEqual(head.image.frame.owner, child.identity) || !checkpointDataEqual(head.image.frame.input, child.input) || !isEqual(head.image.contract, child.contract)) return { kind: 'mismatch', child };
  if (!head.delivery) return { kind: 'continuation', child, image: head.image };
  if (head.delivery.status !== 'succeeded') return { kind: head.delivery.status, child };
  return { kind: 'delivery', child, delivery: head.delivery };
}

/** Only formal restoration projects an independent delivery into a pending parent reception. */
export function resolveCheckpointChild(saved: CheckpointChild, value?: CheckpointHead): { readonly kind: 'continuation' } | { readonly kind: 'delivery'; readonly child: CheckpointChild } {
  // Preserve the live path's missing-record error even for a falsy result from a nonconforming store.
  const result = inspectSavedChild(saved, value || undefined);
  switch (result.kind) {
    case 'failed':
    case 'cancelled':
      if (saved.state.kind === 'failed') throw new Error('Historical failed child cannot be resumed');
      throw new Error('Failed or cancelled child cannot be resumed');
    case 'reception-failed':
      throw new Error('Historical failed child reception cannot be resumed');
    case 'missing':
      throw new Error('Waiting child has no durable continuation; execution is unknown');
    case 'mismatch':
      throw new Error('Child checkpoint differs from parent-owned identity');
    case 'continuation':
      return { kind: 'continuation' };
    case 'returned':
      return { kind: 'delivery', child: saved };
    case 'delivery':
      return { kind: 'delivery', child: { ...saved, state: { kind: 'returned', output: result.delivery.output, progress: result.delivery.progress, reception: { kind: 'pending' } } } };
  }
}

/** Decode once: both the target and its relation retain the same delivered value. */
export function decodeCheckpointChild(child: CheckpointChild, binding: CheckpointBinding | undefined, signal: AbortSignal, receptions: readonly InvocationReceptionBinding[] = []): InvocationChildBaseline {
  const receptionBinding = checkpointReceptionBinding(child, receptions);
  const target = checkpointTarget(child, binding, signal);
  const identity = { target, round: child.round, order: child.order, key: child.key, declarationPosition: child.target.position };
  const state = target.context.state;
  if (child.state.kind === 'waiting') return { ...identity, state: { reception: { status: 'pending' } } };
  if (child.state.kind === 'failed') {
    const returned = { status: 'failed' as const, error: child.state.error, diagnostic: decodeCheckpointDiagnostic(child.state.error), failure: Object.freeze({ ...child.state.failure, error: child.state.error }) };
    const handled = decodeCheckpointHandledReception(child, receptionBinding);
    const reception = handled ? { status: 'handled' as const, output: handled.output, ...(receptionBinding ? { contract: receptionBinding } : {}) } : { status: 'pending' as const };
    return { ...identity, state: { returned, reception } };
  }
  if (state.status !== 'succeeded') throw new Error('Saved delivery did not produce a successful target');
  const returned = { status: 'succeeded' as const, output: state.output };
  const savedReception = decodeCheckpointReception(child, receptionBinding);
  const contract = receptionBinding ? { contract: receptionBinding } : {};
  const reception = savedReception.kind === 'accepted' ? { status: 'accepted' as const, output: savedReception.output, ...contract } : savedReception.kind === 'failed' ? { status: 'failed' as const, error: savedReception.error, diagnostic: decodeCheckpointDiagnostic(savedReception.error), failure: Object.freeze({ ...savedReception.failure, error: savedReception.error }), ...contract } : { status: savedReception.kind, ...contract };
  return { ...identity, state: { returned, reception } };
}

/** Checkpoint policy and encoding do not belong to the live relationship collection. */
export function captureCheckpointChildren(context: InvocationContext, relations: InvocationChildren, savedChildren: ReadonlyMap<string, CheckpointChild>): Pick<InvocationCheckpointFrame, 'nextChildOrder' | 'children'> {
  return { nextChildOrder: relations.nextOrder, children: relations.values().map((relation) => captureCheckpointChild(context, relation, savedChildren.get(relation.invocation.context.id))) };
}

export function captureCheckpointChild(context: InvocationContext, relation: InvocationRelation, saved?: CheckpointChild, encode: (role: string, value: unknown, codec?: CheckpointCodec<any>) => import('@weiliang0121/capix-contracts').CheckpointValue = (_role, value, codec) => (codec ? cloneCheckpointValue(codec.encode(value)) : encodeCheckpointData(value))): CheckpointChild {
  const target = relation.invocation;
  const binding = target.checkpointBinding;
  const identity = target.identity;
  if (!identity) throw new Error('Checkpoint child has no explicit callable identity');
  const position = relation.declarationPosition ?? saved?.target.position;
  if (position === undefined) throw new Error('Checkpoint child has no fixed declaration position');
  const base = { identity, target: { position }, ...(binding ? { contract: { key: binding.key, version: binding.version } } : saved?.contract ? { contract: saved.contract } : {}), round: relation.round, order: relation.order, ...(relation.key ? { key: relation.key } : {}), input: encode('input', target.context.input, binding?.input) };
  if (!relation.returned) {
    if (!base.contract) throw new Error('Waiting child has no checkpoint declaration');
    return { ...base, state: { kind: 'waiting' } };
  }
  if (relation.returned.status === 'failed') {
    const failure = relation.returned.failure;
    const reception = relation.reception;
    if (reception.status === 'handled') {
      if (!failure || !failure.contextId || !['execute', 'receive', 'handling'].includes(failure.phase) || relation.returned.error instanceof InvocationCancelled) throw new Error('Only a completed non-cancelled business-stage failure can have checkpointed handling');
      if (reception.contract && reception.contract.childPosition !== position) throw new Error('Checkpoint handling targets a different child declaration');
      const output = reception.contract ? { output: encode('reception', reception.output, reception.contract.codec) } : reception.output !== undefined ? { output: encode('reception', reception.output) } : {};
      return { ...base, state: { kind: 'failed', error: saved?.state.kind === 'failed' ? saved.state.error : encode('failure', relation.returned.diagnostic ?? RuntimeErrorHelper.format(relation.returned.error), { encode: cloneCheckpointValue, decode: (value) => value }), failure: failureFact(failure), progress: captureChildProgress(target, encode), reception: { kind: 'handled', ...(reception.contract ? { contract: { position: reception.contract.position } } : {}), ...output } } };
    }
    if (relation.round >= context.progress.round || failure?.kind !== 'exception' || !failure.contract || failure.contextId !== target.context.id) throw new Error('Only a prior round declared child exception can be checkpointed as history');
    if (saved?.state.kind === 'failed') return { ...base, state: saved.state };
    return { ...base, state: { kind: 'failed', error: encode('failure', relation.returned.diagnostic ?? RuntimeErrorHelper.format(relation.returned.error), { encode: cloneCheckpointValue, decode: (value) => value }), failure: { kind: 'exception', phase: failure.phase, contextId: failure.contextId, contract: failure.contract }, progress: captureChildProgress(target, encode) } };
  }
  const output = encode('output', relation.returned.output, binding?.output);
  const reception = relation.reception;
  if (reception.status === 'handled') throw new Error('A successful child cannot have a handled failure reception');
  const receptionContract = reception.status !== 'pending' && reception.contract ? { contract: { position: reception.contract.position } } : {};
  if (reception.status !== 'pending' && reception.contract && reception.contract.childPosition !== position) throw new Error('Checkpoint reception targets a different child declaration');
  if (reception.status === 'failed') {
    const failure = reception.failure;
    const continuation = context.continuation;
    const origin = continuation?.origin;
    if (context.progress.round !== 2 || relation.round !== 1 || continuation?.stage !== 'handling' || origin?.kind !== 'child-reception' || origin.child.parentContextId !== context.id || origin.child.childContextId !== identity.contextId || origin.child.parentRound !== relation.round || origin.child.order !== relation.order || failure?.kind !== 'exception' || !failure.contract || failure.contextId !== context.id || failure.phase === 'handling') throw new Error('Only the prior handled declared reception exception can be checkpointed as history');
    if (saved?.state.kind === 'returned' && saved.state.reception.kind === 'failed') return { ...base, state: { kind: 'returned', output, progress: captureChildProgress(target, encode), reception: saved.state.reception } };
    return { ...base, state: { kind: 'returned', output, progress: captureChildProgress(target, encode), reception: { kind: 'failed', ...receptionContract, error: encode('receptionFailure', reception.diagnostic ?? RuntimeErrorHelper.format(reception.error), { encode: cloneCheckpointValue, decode: (value) => value }), failure: { kind: 'exception', phase: failure.phase, contextId: failure.contextId, contract: failure.contract } } } };
  }
  return { ...base, state: { kind: 'returned', output, progress: captureChildProgress(target, encode), reception: reception.status === 'accepted' ? { kind: 'accepted', ...receptionContract, ...(reception.contract ? { output: encode('reception', reception.output, reception.contract.codec) } : reception.output !== undefined ? { output: encode('reception', reception.output) } : {}) } : { kind: reception.status, ...receptionContract } } };
}

function captureChildProgress(target: InvocationTarget, encode: (role: string, value: unknown, codec?: CheckpointCodec<any>) => import('@weiliang0121/capix-contracts').CheckpointValue) {
  const context = target.context;
  const currentInput = encode('currentInput', context.currentInput, target.checkpointBinding?.input);
  return { round: context.progress.round, phase: context.progress.phase, currentInput };
}
