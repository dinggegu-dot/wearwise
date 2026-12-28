#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
model="$root/public/models/clip/vision-q8.onnx"
base=https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523
expected=583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299
verify() {
  local file="$1" sha
  test -f "$file" && test "$(wc -c < "$file" | tr -d '[:space:]')" = 89117001 || { echo "CLIP 文件不存在或大小不对 $file" >&2; return 1; }
  if command -v sha256sum >/dev/null 2>&1; then
    sha="$(sha256sum "$file" | cut -d ' ' -f 1)"
  else
    sha="$(shasum -a 256 "$file" | cut -d ' ' -f 1)"
  fi
  test "$sha" = "$expected" || { echo "CLIP 校验失败 $file" >&2; return 1; }
  echo "CLIP 模型校验通过 $file"
}
if test "${1:-}" = '--verify'; then
  test "$#" -eq 2
  verify "$2"
  exit
fi
test "$#" -eq 0
if test -f "$model"; then
  verify "$model"
  exit
fi
mkdir -p "$(dirname "$model")"
part="$(mktemp "$model.part.XXXXXX")"
trap 'rm -f "$part"' EXIT
curl --fail --proto '=https' --location --retry 3 --retry-delay 2 --max-time 300 --output "$part" "$base/onnx/vision_model_quantized.onnx"
verify "$part"
mv "$part" "$model"
trap - EXIT
verify "$model"
