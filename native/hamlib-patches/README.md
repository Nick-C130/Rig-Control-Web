# Hamlib patches waiting to go into hamlib-RCW

The bundled `rigctld` binaries are built from the private hamlib-RCW fork. These patches still
need to be applied there.

## g90-rfpower-meter.patch

Adds `RFPOWER_METER` (CI-V `15 11`) to the Xiegu G90 driver so the app can show TX power.
Written against upstream Hamlib `ba5c3640c8`; apply with `git apply --3way`.

- It compiles on Windows (MSYS2 UCRT64). It has not been run against a radio.
- The raw reading is converted with Hamlib's default Icom power curve. Compare it with the G90's
  own meter and adjust if needed.
- Do not swap the bundled `rigctld` for a plain upstream build: the fork's G90 backend is newer
  than upstream's (`20250517.16` against `.12`) and differs in PTT type and RIT.
