# Parity frames

`android/` is the reference: one PNG per parity label, captured from
`android-ui-debug.yml` and committed so the iOS loop compares against a fixed
reference instead of rebuilding an APK every push.

Refresh with `python3 -m tools.ui_parity.fetch --capture-android --save-baseline`.

`ios/` is the last `ios-ui-debug.yml` capture of the same labels, committed so
`python3 -m tools.ui_parity.preview --baseline` renders both sides on a fresh clone.
It is a snapshot, not a reference: a new iOS run replaces it.

| frame | scenario |
| --- | --- |
| `01-launcher.png` | `launcher` |
| `02-hub-apex-pos.png` | `hub-apex-pos` |
| `03-hub-apex-pos-scrolled.png` | `hub-apex-pos-scrolled` |
| `04-hub-owner.png` | `hub-owner` |
| `05-hub-owner-scrolled.png` | `hub-owner-scrolled` |
| `06-hub-customer.png` | `hub-customer` |
| `07-hub-customer-scrolled.png` | `hub-customer-scrolled` |
| `08-hub-motorbike.png` | `hub-motorbike` |
| `09-hub-motorbike-scrolled.png` | `hub-motorbike-scrolled` |
| `10-hub-client1.png` | `hub-client1` |
| `11-hub-client1-scrolled.png` | `hub-client1-scrolled` |
| `12-hub-chama.png` | `hub-chama` |
| `13-hub-chama-scrolled.png` | `hub-chama-scrolled` |
| `14-hub-kinyozi.png` | `hub-kinyozi` |
| `15-hub-kinyozi-scrolled.png` | `hub-kinyozi-scrolled` |
