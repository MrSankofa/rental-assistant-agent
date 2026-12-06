#!/usr/bin/env bash

set -euo pipefail

cd "$(dirname "$0")/.."

export NG_CLI_ANALYTICS=false

(
  cd staff-ui

  npm run build -- --base-href=/staff-v3/
)

SOURCE="staff-ui/dist/staff-ui/browser"
TARGET="public/staff-v3"

test -f "$SOURCE/index.html"

python3 <<'PY'
from pathlib import Path
import shutil

source=Path("staff-ui/dist/staff-ui/browser")
target=Path("public/staff-v3")

assert '<base href="/staff-v3/">' in (
    source/"index.html"
).read_text()

allowed={
    ".html",".js",".css",".ico",
    ".png",".svg",".woff2"
}

files=[
    p for p in source.iterdir()
    if p.is_file()
    and not p.is_symlink()
    and p.suffix in allowed
]

assert any(p.suffix==".js" for p in files)
assert any(p.suffix==".css" for p in files)

if target.exists():
    assert target.is_dir()
    assert not target.is_symlink()
    shutil.rmtree(target)

target.mkdir(parents=True)

for file in files:
    shutil.copy2(file,target/file.name)

print("ANGULAR_DISTRIBUTION_FILE_COUNT:",len(files))
print("ANGULAR_PRIVATE_BASE_HREF_PASS")
PY
