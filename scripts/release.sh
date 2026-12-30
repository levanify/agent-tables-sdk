#!/bin/sh
# Makes release/agent-tables-<version>.tgz: the committed files and the built page. `pnpm install --prod && pnpm start` runs it.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
pnpm build
rm -rf release && mkdir -p release/agent-tables
git archive HEAD | tar -x -C release/agent-tables
cp -R app/dist release/agent-tables/app/dist
cd release
tar -czf "agent-tables-$version.tgz" agent-tables
rm -rf agent-tables
if command -v sha256sum >/dev/null; then sha256sum ./*.tgz; else shasum -a 256 ./*.tgz; fi | sed 's|\./||' > SHA256SUMS
