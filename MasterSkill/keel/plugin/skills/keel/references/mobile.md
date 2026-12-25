# Mobile & cross-platform (`mobile`)

Static snapshot. Live provider status: `keel playbook mobile` or `keel capabilities --domain mobile`.

## Procedure
1. Build with Gradle/Expo; install to an emulator or authorized device via adb; capture screenshots (`adb exec-out screencap -p`) and inspect.
2. iOS/macOS builds are impossible on this Linux host (needs Xcode).

## Providers
- `skill/jetpack-compose-performance`: compose perf
- `skill/edge-to-edge`: insets
- `skill/navigation-3`: navigation
- `skill/r8-analyzer`: shrinker
- `skill/migrate-xml-views-to-jetpack-compose`: migration
- `skill/expo-router`: expo routing
- `skill/expo-ui`: expo UI
- `skill/expo-upgrade`: SDK upgrades
- `skill/expo-dev-client`: dev client
- `skill/testing-setup`: android tests
- `adb`: device control
- `gradle`: build

## Verify with
`keel check image`, a11y (via web)

## Needs the user's go-ahead
installing on a physical device, publishing to stores
