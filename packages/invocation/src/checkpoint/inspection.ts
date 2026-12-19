import { cloneCheckpointImage, cloneCheckpointValue, type CheckpointImage } from '@weiliang0121/capix-checkpoint';
import { RuntimeError, stableValue, type CallableKind, type InvocationIdentity, type Stable } from '@weiliang0121/capix-contracts';
import { isEqual } from 'es-toolkit';
import { checkpointDataEqual, runCheckpointCheck } from './data.js';
import { checkCheckpointReferences, decodeCheckpointDiagnostic, decodeCheckpointFrame } from './facts.js';
import type { InvocationCheckpointWork } from './work.js';

type Work = InvocationCheckpointWork<any, any, any>;
export type CheckpointDeclarationStage = 'declaration' | 'image' | 'owner' | 'contract' | 'point' | 'input' | 'references' | 'frame' | 'state' | 'check';

/** Only the read-only entry classifies failures. Live restoration retains the original error. */
export class CheckpointDeclarationError extends RuntimeError {
  constructor(
    readonly stage: CheckpointDeclarationStage,
    cause?: unknown,
  ) {
    super('CHECKPOINT_DECLARATION_INVALID', `Checkpoint declaration check failed at ${stage}`, { stage }, { cause });
    this.name = 'CheckpointDeclarationError';
  }
}

export function incompatibleCheckpoint(work: Work, image: CheckpointImage, owner: InvocationIdentity): CheckpointDeclarationStage | undefined {
  if (image.formatVersion !== 6 || image.frame.round !== 1 || image.frame.continuation !== undefined) return 'image';
  if (!isEqual(image.frame.owner, owner)) return 'owner';
  if (image.contract.key !== work.key || image.contract.version !== work.version) return 'contract';
  if (!Object.hasOwn(work.points, image.point) || !work.points[image.point]) return 'point';
}

export function checkCheckpointInputs<Input>(work: InvocationCheckpointWork<Input, any, any>, image: CheckpointImage, input: Stable<Input>, currentInput: Stable<Input>): void {
  if (!checkpointDataEqual(cloneCheckpointValue(work.input.encode(currentInput)), image.frame.currentInput) || !checkpointDataEqual(cloneCheckpointValue(work.input.encode(input)), image.frame.input)) throw new Error('Checkpoint input changed during binding');
}

function inspect<Value>(stage: CheckpointDeclarationStage, read: () => Value): Value {
  try {
    return read();
  } catch (cause) {
    throw new CheckpointDeclarationError(stage, cause);
  }
}

/** Share decoding and the synchronous query boundary. Live calls fence their relation collection
 * and propagate original errors. Inspection checks references before decoding any child. */
export function checkSavedPoint(work: Work, image: CheckpointImage, readFacts?: (read: () => void) => void): void {
  const point = work.points[image.point]!;
  const decode = () => decodeCheckpointFrame(image.frame, work, work.children, work.receptions);
  const decoded = readFacts ? decode() : inspect('frame', decode);
  if (readFacts) checkCheckpointReferences(image.frame, image.references, point.references);
  const check = () => {
    if (readFacts && !point.check) return;
    const decodeState = () => stableValue(point.state.decode(image.state));
    const state = readFacts ? decodeState() : inspect('state', decodeState);
    const author = () => runCheckpointCheck(() => point.check?.(image.frame, state, image.references, decoded));
    if (readFacts) author();
    else inspect('check', author);
  };
  if (readFacts) readFacts(check);
  else check();
}

/** Check one fixed work declaration. No Store, Context, child execution, or permission to resume. */
export function checkCheckpointWork(work: Work, kind: CallableKind, value: CheckpointImage, expectedOwner: InvocationIdentity): void {
  const image = inspect('image', () => cloneCheckpointImage(value));
  // Use the same identity fields as a newly constructed call, independent of saved metadata.
  const owner = inspect('owner', () => {
    const expected = stableValue<InvocationIdentity>(expectedOwner);
    if (expected.kind !== kind) throw new Error('Checkpoint owner differs from the declared callable kind');
    return { contextId: expected.contextId, kind, ...(expected.parentContextId === undefined ? {} : { parentContextId: expected.parentContextId }) };
  });
  const mismatch = incompatibleCheckpoint(work, image, owner);
  if (mismatch) throw new CheckpointDeclarationError(mismatch);
  inspect('input', () => {
    const input = stableValue(work.input.decode(image.frame.input));
    const currentInput = stableValue(work.input.decode(image.frame.currentInput));
    checkCheckpointInputs(work, image, input, currentInput);
  });
  inspect('references', () => checkCheckpointReferences(image.frame, image.references, work.points[image.point]!.references));
  // The live path installs diagnostic baselines even for facts the author never queries.
  inspect('frame', () => {
    for (const { state } of image.frame.children) {
      if (state.kind === 'failed') decodeCheckpointDiagnostic(state.error);
      if (state.kind === 'returned' && state.reception.kind === 'failed') decodeCheckpointDiagnostic(state.reception.error);
    }
  });
  checkSavedPoint(work, image);
}
