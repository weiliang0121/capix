import type { CheckpointImage } from '@weiliang0121/capix-checkpoint';
import type { InvocationIdentity } from '@weiliang0121/capix-contracts';
import { CheckpointDeclarationError, checkCheckpointWork } from '@weiliang0121/capix-invocation';
import { resolveDeclaration, type AnyCallable } from '../binding/declarations.js';
import { installedConstruction } from './construction.js';
import { bindDeclaration } from './install.js';

/** Validate one saved image against the trusted declaration, without installing or resuming it.
 * Codecs and author checks must be pure and synchronous. A match grants no execution rights. */
export function checkCheckpointDeclaration(definition: AnyCallable, image: CheckpointImage, expectedOwner: InvocationIdentity): void {
  let binding;
  try {
    binding = installedConstruction(definition)?.binding ?? bindDeclaration(resolveDeclaration(definition));
  } catch (cause) {
    throw new CheckpointDeclarationError('declaration', cause);
  }
  if (!binding.work.checkpoint) throw new CheckpointDeclarationError('declaration');
  checkCheckpointWork(binding.work.checkpoint, binding.declaration.kind, image, expectedOwner);
}
