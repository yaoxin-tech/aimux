import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { installMethodOf, selfUpdateCommand } from './selfUpdate.js';

test('installMethodOf distinguishes Tauri desktop installs from npm and source checkouts', () => {
  // Explicit shell marker injected by src-tauri sidecar spawn.
  assert.equal(installMethodOf({ AIMUX_DESKTOP_SHELL: '1' }, pathToFileURL('D:\\repo\\src\\client\\lib\\selfUpdate.js').href), 'desktop');

  // Windows NSIS/MSI staged runtime layout (<install>/resources/aimux/...).
  assert.equal(
    installMethodOf({}, pathToFileURL('D:\\workSoftware\\aimux\\resources\\aimux\\src\\client\\lib\\selfUpdate.js').href),
    'desktop',
  );
  // POSIX staged runtime layout.
  assert.equal(
    installMethodOf({}, pathToFileURL('/opt/aimux/resources/aimux/src/client/lib/selfUpdate.js').href),
    'desktop',
  );
  // npm global install.
  assert.equal(
    installMethodOf({}, pathToFileURL('C:\\Users\\demo\\AppData\\Roaming\\npm\\node_modules\\aimux\\src\\client\\lib\\selfUpdate.js').href),
    'npm',
  );
  // Plain git checkout.
  assert.equal(
    installMethodOf({}, pathToFileURL('D:\\project\\aimux\\src\\client\\lib\\selfUpdate.js').href),
    'source',
  );
});

test('selfUpdateCommand never suggests git pull for desktop installs', () => {
  assert.equal(selfUpdateCommand({}, 'desktop'), '');
  assert.equal(selfUpdateCommand({}, 'source'), 'git pull（源码目录运行）');
  assert.equal(selfUpdateCommand({}, 'npm'), 'npm i -g aimux');
  assert.equal(selfUpdateCommand({ updates: { channel: 'beta' } }, 'npm'), 'npm i -g aimux@beta');
});
