#!/bin/sh
# Xcode Cloud: the Xcode project is generated from project.yml, so make it before building.
# Build numbers start at 1001, so they never meet the ones from GitHub Actions (run number + 100).
# Apple wants rising numbers within one version: upload a version from one of the two only.
set -eu
brew install xcodegen
cd "$CI_PRIMARY_REPOSITORY_PATH/ios"
if [ -n "${CI_BUILD_NUMBER:-}" ]; then
  sed -i '' "s/CURRENT_PROJECT_VERSION: \"1\"/CURRENT_PROJECT_VERSION: \"$((CI_BUILD_NUMBER + 1000))\"/" project.yml
fi
xcodegen generate
# Xcode Cloud doesn't look up package versions itself: it needs the list, and the generated project has none.
# After changing a package version in project.yml, copy the new list from the project to ios/Package.resolved.
mkdir -p Vindhu.xcodeproj/project.xcworkspace/xcshareddata/swiftpm
cp Package.resolved Vindhu.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/
