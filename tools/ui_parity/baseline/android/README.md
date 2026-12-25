# Android reference frames

One PNG per parity label, captured from `android-ui-debug.yml` and committed so the
iOS loop compares against a fixed reference instead of rebuilding an APK every push.

Refresh with `python3 -m tools.ui_parity.fetch --capture-android --save-baseline`.

| frame | scenario |
| --- | --- |
| `01-launcher.png` | `launcher` |
| `02-hub-apex-pos.png` | `hub-apex-pos` |
| `03-hub-apex-pos-scrolled.png` | `hub-apex-pos-scrolled` |
| `04-hub-owner.png` | `hub-owner` |
| `05-hub-owner-scrolled.png` | `hub-owner-scrolled` |
| `06-hub-customer.png` | `hub-customer` |
| `07-hub-customer-scrolled.png` | `hub-customer-scrolled` |
