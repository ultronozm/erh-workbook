;;; -*- lexical-binding: t; -*-
;; Reindent sheets as AUCTeX's `indent-region' does, with default settings,
;; so that reindenting a region in Emacs leaves the source unchanged.
;; Usage: emacs --batch -l scripts/auctex-indent.el FILE.tex...
;; If AUCTeX is not on the load path, set AUCTEX_ELPA to a package
;; directory that contains it.
(let ((dir (getenv "AUCTEX_ELPA")))
  (when dir (setq package-user-dir dir)))
(require 'package)
(package-initialize)
(require 'tex-site)
(require 'latex)
(setq-default indent-tabs-mode nil)
(dolist (f command-line-args-left)
  (with-current-buffer (find-file-noselect f)
    (LaTeX-mode)
    (setq indent-tabs-mode nil)
    (indent-region (point-min) (point-max))
    (delete-trailing-whitespace)
    (save-buffer)
    (message "indented %s" f)))
(setq command-line-args-left nil)
