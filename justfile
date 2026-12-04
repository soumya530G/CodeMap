# Everyday tasks. Run `just` to list them.

set shell := ["bash", "-euo", "pipefail", "-c"]

version := `node -p "require('./package.json').version"`

# list recipes
default:
    @just --list --unsorted

# install dependencies (also builds)
install:
    npm ci

# run the server and viewer with live reload
dev:
    npm run dev

# format everything with prettier
pretty:
    npm run format

# check formatting without changing files
fmt-check:
    npm run format:check

# type-check the CLI/tests and the viewer
types:
    npx tsc --noEmit -p .
    cd viewer && npx tsc --noEmit -p .

# run the test suite (about 4 minutes)
test:
    npm test

# build the viewer and the CLI
build:
    npm run build

# quick checks: formatting and types
lint: fmt-check types

# everything CI runs
check: lint test build

# what the package would contain, without publishing
pack:
    npm pack --dry-run

# tag the version in package.json as vX.Y.Z and push the tag (CI then releases)
tag:
    #!/usr/bin/env bash
    set -euo pipefail
    t="v{{ version }}"
    [ -z "$(git status --porcelain)" ] || { echo "working tree is not clean"; exit 1; }
    git rev-parse "$t" >/dev/null 2>&1 && { echo "tag $t already exists"; exit 1; }
    git tag -a "$t" -m "$t"
    git push origin "$t"
    echo "pushed $t; watch it with: just ci"

# bump to VERSION (e.g. `just release 0.2.0`), commit, tag and push; CI tests and publishes
release VERSION: lint
    #!/usr/bin/env bash
    set -euo pipefail
    v="{{ VERSION }}"
    [[ "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "VERSION must look like 1.2.3 (no leading v)"; exit 1; }
    [ "$(git branch --show-current)" = main ] || { echo "release from main"; exit 1; }
    [ -z "$(git status --porcelain)" ] || { echo "working tree is not clean"; exit 1; }
    grep -q "^## \[$v\]" CHANGELOG.md || { echo "add a '## [$v] - $(date +%F)' section to CHANGELOG.md first"; exit 1; }
    git rev-parse "v$v" >/dev/null 2>&1 && { echo "tag v$v already exists"; exit 1; }
    npm version "$v" --no-git-tag-version >/dev/null
    git add package.json package-lock.json
    git commit -m "chore(release): v$v"
    git tag -a "v$v" -m "v$v"
    git push origin main "v$v"
    echo "pushed v$v; watch it with: just ci"

# show the latest GitHub Actions runs
ci:
    gh run list --limit 6
