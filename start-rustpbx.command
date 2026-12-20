#!/bin/bash
set -euo pipefail
umask 077

root="$(cd "$(dirname "$0")" && pwd -P)"
binary="${RUSTPBX_BIN:-$root/.local/rustpbx-0.5.0/rustpbx}"
if [[ ! -x "$binary" ]]; then
  printf '找不到 RustPBX 0.5.0。可用 RUSTPBX_BIN 指向该版本的可执行文件。\n' >&2
  exit 1
fi
binary="$(cd "$(dirname "$binary")" && pwd -P)/$(basename "$binary")"
if ! "$binary" --version | grep -Eq '^rustpbx 0\.5\.0(-(dev|unknown|[[:xdigit:]]+)?(-dirty)?-(community|commerce))?$'; then
  printf '此入口使用 RustPBX 0.5.0。\n' >&2
  exit 1
fi
mkdir -p "$root/.local"
if (( $# == 0 )); then
  run="$root/.local/rustpbx"
  mkdir -p "$run"
  set -- --console
else
  run="$(mktemp -d "$root/.local/rustpbx-run.XXXXXXXX")"
fi

for arg in "$@"; do
  [[ "$arg" == --console ]] || continue
  assets="$root/.local/rustpbx-0.5.0"
  for directory in templates static locales; do
    if [[ ! -d "$assets/$directory" ]]; then
      printf '缺少 RustPBX 0.5.0 后台资源：%s\n' "$assets/$directory" >&2
      exit 1
    fi
    if [[ ! -d "$run/$directory" ]]; then
      ln -s "$assets/$directory" "$run/$directory"
    fi
  done
  break
done

config="$run/rustpbx.toml"
if [[ ! -f "$config" ]]; then
  config="$(python3 "$root/rustpbx-config.py" "$run" "$@")"
fi
printf 'RustPBX 运行目录 %s\n' "$run"
cd "$run"
ready_dir="$(mktemp -d "$run/.compat.XXXXXXXX")"
ready="$ready_dir/ready"
python3 "$root/sip-sdp-compat.py" "$run/sip-compat.json" "$ready" &
compat=$!
pbx=
stop() {
  trap - EXIT
  if [[ -n "$pbx" ]]; then
    kill "$pbx" 2>/dev/null || true
    wait "$pbx" 2>/dev/null || true
  fi
  kill "$compat" 2>/dev/null || true
  wait "$compat" 2>/dev/null || true
  rm -f "$ready"
  rmdir "$ready_dir"
}
trap stop EXIT
trap 'exit 0' INT TERM
for ((attempt=0; attempt<40; attempt++)); do
  [[ ! -f "$ready" ]] || break
  kill -0 "$compat" 2>/dev/null || exit 1
  sleep .05
done
if [[ ! -f "$ready" ]]; then
  printf '本机 SIP 适配监听未就绪。\n' >&2
  exit 1
fi
"$binary" --conf "$config" &
pbx=$!
while kill -0 "$pbx" "$compat" 2>/dev/null; do
  sleep 1
done
if kill -0 "$pbx" 2>/dev/null; then
  printf '本机 SIP 适配进程已退出。\n' >&2
  exit 1
fi
wait "$pbx"
