# Spektra Studio

**Spectroscopy in the browser – no installation, no server, your data never leaves your computer.**

Spektra Studio processes, evaluates and publishes spectra from IR, Raman, UV-Vis, NMR and GC-MS instruments.
It is plain HTML + JavaScript: open `studio.html` in Chrome or Edge and start working.

## What it does

| | |
|---|---|
| **Read** | Thermo OMNIC `.spa/.spg`, Bruker OPUS (`.0`, `.1`…), JCAMP-DX, Galactic `.spc`, CSV/TXT/XLSX (decimal comma, semicolons, Cary column pairs…), **Bruker NMR** experiment folders (processed 1D `pdata/*/1r`), **Agilent ChemStation GC-MS** `*.D` folders (`DATA.MS`, `RESULTS.CSV`) |
| **Prepare** | baseline, normalization, smoothing, cropping, ATR correction, unit conversion, despiking, filling the ATR diamond region – every step is recorded, can be switched off, undone and replayed on other spectra (batch) |
| **Analyse** | peak picking, band comparison across samples, difference spectra, band decomposition (Gauss/Lorentz/Voigt), FSD and 2nd derivative, calibration and kinetics, IR correlation table, structure ↔ band assignment (OpenChemLib) |
| **NMR** | integrals, first-order multiplets (s, d, t, q, dd, td, ddd… with *J* in Hz), solvent referencing, ¹³C peak lists |
| **GC-MS** | TIC chromatogram, mass spectrum at any retention time (click the peak), background subtraction, ChemStation integration |
| **Write** | characterization text in journal style – `¹H NMR (400 MHz, CDCl₃) δ 7.26 (d, J = 8.0 Hz, 2H)…`, ¹³C, IR (ATR), MS (EI) – copied with formatting into Word |
| **Figures** | publication figures (single/double column, thesis, slides), stacked/overlaid, labels, SVG/PNG |
| **Organise** | work directly in a folder (originals are never modified; edits go to a `Spektra/` subfolder), project tags and a catalog across a whole folder tree, copy files per project |

Languages: English and Czech (switch in the top bar).

## Run it

**Simplest:** download or clone the repository and open `studio.html` in Chrome or Edge.

Working with folders (File System Access API) needs Chrome or Edge. Firefox and Safari can open files, not folders.
If your browser restricts local files, serve the folder:

```
python -m http.server 8765
```

then open <http://localhost:8765/studio.html>.

`index.html` is the older single-page interface (Czech), kept for compatibility.

## Develop

No build step, no dependencies. Tests run in Node.js (≥ 18):

```
node tests/run.js
```

The runner checks the syntax of every JS file, the core (file formats, processing, fitting), band detection,
the Bruker and Agilent readers on synthetic data, NMR multiplet analysis and the completeness of the Czech translation
(`tools/i18n-check.js`).

**Structure**

```
studio.html           Spektra Studio (main app)
js/core.js io.js …    shared core: data model, file formats, processing, fitting, macros
js/bruker.js          Bruker NMR reader          js/agilent.js   Agilent GC-MS reader
js/nmr.js             NMR evaluation and characterization texts
js/studio/*.js        Studio UI modules (prep, analysis, figure, workspace, catalog, NMR, MS…)
js/studio/i18n/       Czech translation (English is the source language)
lib/openchemlib/      OpenChemLib (BSD-3-Clause) for structures
tests/                Node tests and small synthetic test data
```

**Translations:** UI strings are written in English as `__('Text')`; the Czech dictionary is `js/studio/i18n/cs.js`.
`node tools/i18n-check.js` lists missing and unused keys.

## Privacy

Everything runs locally in the browser. Files are read from your disk and nothing is uploaded anywhere.

## License

MIT – see [LICENSE](LICENSE). OpenChemLib is distributed under its own BSD-3-Clause license (`lib/openchemlib/LICENSE`).
