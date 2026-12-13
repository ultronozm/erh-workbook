# ERH via exercises

Short exercise sheets presenting OpenAI's proof of the extended Riemann hypothesis for Dedekind zeta functions (<https://github.com/openai/math>, commit `0a7d702`), in the style of Onishchik–Vinberg.  Start with the index `20261214T000000--erh-workbook__guide.org`, which gives the reading order and the sources.

A different proof, of the generalized Riemann hypothesis for Dirichlet L-functions, is presented in *GRH via exercises* (<https://ultronozm.github.io/grh-workbook/>).

Build a sheet with `latexmk -pdf FILE.tex`.  Cross-sheet references use `xr`, so build earlier sheets first.  Chapter numbers come from the order of the index, through `chapters.tex`, which `tex-site chapters update` generates; see `CONTRIBUTING.md`.

## License

The sheets and the index are licensed under the Creative Commons Attribution 4.0 International license (`LICENSE`).
