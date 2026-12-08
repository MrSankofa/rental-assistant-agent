#!/usr/bin/env bash

set -Eeuo pipefail

cd "$(dirname "$0")/.."

export NG_CLI_ANALYTICS=false

test "$(node -p 'process.versions.node.split(".")[0]')" = "22"

SOURCE="staff-ui/dist/staff-ui/browser"
TARGET="public/staff-v3"

test -f staff-ui/package-lock.json

(
  cd staff-ui

  npm run build -- \
    --configuration=production \
    --base-href=/staff-v3/
)

node - "$SOURCE" <<'JS'
const {
  verifyDistribution
} = require("./scripts/verify-angular-staff");

verifyDistribution(process.argv[2]);

console.log("ANGULAR_SOURCE_DISTRIBUTION_PASS");
JS

python3 <<'PY'
from pathlib import Path
import shutil
import tempfile

source = Path("staff-ui/dist/staff-ui/browser")
target = Path("public/staff-v3")

assert source.is_dir()
assert not source.is_symlink()

target.parent.mkdir(parents=True, exist_ok=True)

assert not target.is_symlink()

if target.exists():
    assert target.is_dir()

with tempfile.TemporaryDirectory(
    prefix=".staff-v3-build-",
    dir=target.parent
) as temporary:

    prepared = Path(temporary) / "prepared"
    previous = Path(temporary) / "previous"

    shutil.copytree(source, prepared)

    try:
        if target.exists():
            target.rename(previous)

        prepared.rename(target)

    except Exception:
        if previous.exists() and not target.exists():
            previous.rename(target)

        raise

print("ANGULAR_DISTRIBUTION_REPLACED_PASS")
PY

node scripts/verify-angular-staff.js "$SOURCE" "$TARGET"

echo "ANGULAR_PRIVATE_BUILD_COMPLETE"
