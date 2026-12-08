// Package the already-built frontend for isolated native QA. Never builds release mode.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { localSigningIdentity } from './local-signing.mjs';
const cwd = resolve(import.meta.dirname, '..');
const identity = localSigningIdentity();
if (!identity) throw new Error('Persistent local signing identity is required.');
const env = { ...process.env, CARGO_NET_OFFLINE: 'true', PATH: `${dirname(process.execPath)}:${homedir()}/.cargo/bin:${process.env.PATH}` };
const run = (command, args) => {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
};
const config = { build: { beforeBuildCommand: null }, productName: 'Octode Search Check', identifier: 'dev.octode.searchcheck' };
run(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'build', '--debug', '--bundles', 'app', '--no-sign', '--ci', '--config', JSON.stringify(config), '--', '--locked']);
const app = 'src-tauri/target/debug/bundle/macos/Octode Search Check.app';
run('codesign', ['--force', '--deep', '--sign', identity, '--timestamp=none', app]);
run('codesign', ['--verify', '--deep', '--strict', app]);
console.log('Isolated debug QA bundle signed and verified.');
