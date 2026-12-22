# Container hardening

`seccomp-docker-default.json` is an unmodified copy of Docker's default seccomp
profile, vendored from [moby/profiles](https://github.com/moby/profiles) at commit
`8c7b0d245fcc96dcb12ded02e1c2a976933cda90`.

`seccomp-chromium.json` is generated from it by `build-seccomp.mjs`. Regenerate with:

```sh
node docker/build-seccomp.mjs
```

## Why a custom profile

Chromium's sandbox needs to create a user namespace. Docker's default profile only
allows `clone(CLONE_NEWUSER)`, `unshare` and `chroot` for containers holding
`CAP_SYS_ADMIN` / `CAP_SYS_CHROOT`:

| syscall   | default rule                              |
|-----------|-------------------------------------------|
| `clone`   | unrestricted only with `CAP_SYS_ADMIN`; otherwise `CLONE_NEWUSER` is masked off |
| `unshare` | only with `CAP_SYS_ADMIN`                 |
| `chroot`  | only with `CAP_SYS_CHROOT`                |

We run with `--cap-drop ALL`, so none of those rules match and Chromium aborts with
`No usable sandbox!`. Rather than granting `CAP_SYS_ADMIN` (which would permit far
more than namespace creation) or passing `--no-sandbox` (which removes Chromium's own
sandbox entirely), this profile re-allows exactly those three syscalls.

Inside the container Chromium drops into an unprivileged user namespace where it applies
its own seccomp-BPF filter, so the renderer ends up with `Seccomp: 2` (filter mode) and
`NoNewPrivs: 1`.

## Required run flags

```sh
docker run --rm --init \
  --user pwuser \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --security-opt seccomp=docker/seccomp-chromium.json \
  --shm-size=1g \
  inp-lab-runner --scenario slow-menu
```

`--shm-size=1g` avoids Chromium crashes on the default 64 MB `/dev/shm`.
`--init` reaps zombie browser processes. Never `--privileged`, never `--no-sandbox`.
