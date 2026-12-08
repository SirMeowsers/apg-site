import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function buildMachinePackage() {
  const script = fileURLToPath(new URL('./package.py', import.meta.url));
  return execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-I', script]);
}
