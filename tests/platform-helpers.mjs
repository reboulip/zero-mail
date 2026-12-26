import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { platform } from 'node:os';

export const POSIX_PERMISSIONS = {
  skip: platform() === 'win32' ? 'Modes POSIX non applicables sous Windows' : false,
};

export function assertPosixMode(path, expected) {
  assert.equal(statSync(path).mode & 0o777, expected);
}
