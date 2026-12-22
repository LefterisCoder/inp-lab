// Regenerates seccomp-chromium.json from Docker's pinned default profile.
//   node docker/build-seccomp.mjs
//
// Chromium's layered sandbox needs a user namespace. Docker's default profile
// allows clone(CLONE_NEWUSER), unshare and chroot ONLY for containers that hold
// CAP_SYS_ADMIN / CAP_SYS_CHROOT. We drop every capability instead, so those
// rules never match and the zygote dies with "No usable sandbox!".
// This profile re-allows exactly those three syscalls and nothing else.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const profile = JSON.parse(readFileSync(join(here, 'seccomp-docker-default.json'), 'utf8'));

const ALLOW = ['chroot', 'clone', 'unshare'];
profile.syscalls.push({
  names: ALLOW,
  action: 'SCMP_ACT_ALLOW',
  args: [],
  comment: "Chromium's user-namespace sandbox; see docker/build-seccomp.mjs",
});

writeFileSync(join(here, 'seccomp-chromium.json'), JSON.stringify(profile, null, 2) + '\n');
console.log(`seccomp-chromium.json written: Docker default + ALLOW ${ALLOW.join(', ')}`);
