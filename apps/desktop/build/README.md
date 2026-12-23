# Build resources

electron-builder reads this directory (`directories.buildResources`).

| File                     | Used by                                      |
| ------------------------ | -------------------------------------------- |
| `entitlements.mac.plist` | macOS hardened runtime (`mac.entitlements`)  |
| `icon.png`               | 1024×1024 Linux icon                         |
| `icon.icns`              | macOS icon (`mac.icon`), with Apple's margin |
| `icon.ico`               | Windows icon (`win.icon`), 16 to 256 px      |

`pnpm brand:build` writes the three icons from the logo source
(`packages/design-system/src/components/brand-art.ts`; DESIGN.md §7.7). It needs macOS for `iconutil` and
Playwright's Chromium. Do not edit the files by hand. The installed icon is always the brand
version; it does not follow the app theme.
