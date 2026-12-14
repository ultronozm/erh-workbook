#!/bin/bash
# tex-site `final` hook: fail if a sheet compiled in this build left a
# reference or citation unresolved.  Only fresh logs are present, so
# carried-forward sheets are not rechecked.
set -o pipefail
logs=$(ls -- *__workbook.log 2>/dev/null) || exit 0
if found=$(grep -E -H "(Reference|Citation) .* undefined|There were undefined|Label\(s\) may have changed|Rerun to get cross-references" $logs); then
    echo "Unresolved references:" >&2
    echo "$found" >&2
    printf '### Unresolved references\n\n```\n%s\n```\n' "$found" >> "$TEX_SITE_SUMMARY"
    exit 1
fi
