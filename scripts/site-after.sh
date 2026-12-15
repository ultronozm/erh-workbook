#!/bin/bash
# Export the chart before the final hook adds the site theme and CSP.
set -e
python3 scripts/make-flowchart.py
emacs -Q --batch -l "$TEX_SITE_ENGINE/tex2html.el" \
    --eval '(progn (setq org-html-validation-link nil org-html-postamble nil) (find-file "flowchart.org") (org-html-export-to-html))'
