# Third-party code and data

`engine.ts` and `maps.ts` are a TypeScript translation of
[DVOACAP](https://github.com/VE3NEA/DVOACAP) by Alex Shovkoplyas (VE3NEA), a
reimplementation of VOACAP. The coefficient files in `data/` are DVOACAP's
CCIR coefficients, taken from the `dvoacap` 1.0.2 package on PyPI. VOACAP itself
was developed by the Voice of America and NTIA/ITS.

Left out of the translation: service probability, multipath probability,
required power gain, field strength, antenna models and the URSI option.

## MIT License

Copyright (c) 2025 Alex Shovkoplyas

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The reference outputs in `tests/fixtures/voacap/` come from the same project's
`SampleIO` folder (original VOACAP runs).
