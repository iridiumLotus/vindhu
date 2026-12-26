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
# Xcode Cloud builds only with a list of package versions, and the generated project has none yet.
xcodebuild -resolvePackageDependencies -project Vindhu.xcodeproj
