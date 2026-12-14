/**
 * The `APXW` container now lives in `@apex/workspace-bin` so the authoring dev-server and the
 * apex-kit-backed gateway seal with exactly the same code. Re-exported here because the
 * dev-server's routes and tests import this path.
 */
export {
  MAGIC,
  VERSION,
  decodeWorkspaceBin,
  encodeWorkspaceBin,
  isEncryptedWorkspaceBin,
  sha256Bytes,
  sha256Hex,
  toHex,
  workspaceKeyFrom,
} from '@apex/workspace-bin'
