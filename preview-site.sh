#!/bin/bash
# Build a local preview of the site into _site/ with the tex-site engine,
# exactly as CI does (tex-site preview), and optionally serve it.
#
#   ./preview-site.sh [--all] [--port 8000]
#
# The engine is a checkout of https://github.com/ultronozm/tex-site at
# the version named in .github/workflows/site.yml: $TEX_SITE, or
# ../tex-site beside this repository.
set -eo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
engine=${TEX_SITE:-$here/../tex-site}
if [ ! -x "$engine/bin/tex-site" ]; then
    echo "No tex-site engine at $engine; set TEX_SITE to a checkout." >&2
    exit 1
fi
exec "$engine/bin/tex-site" --root "$here" preview "$@"
