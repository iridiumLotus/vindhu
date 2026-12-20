#!/bin/sh
# Xcode Cloud: the Xcode project is generated from project.yml, so make it before building.
# Build numbers continue after the GitHub Actions ones (last was 14).
set -eu
brew install xcodegen
cd "$CI_PRIMARY_REPOSITORY_PATH/ios"
if [ -n "${CI_BUILD_NUMBER:-}" ]; then
  sed -i '' "s/CURRENT_PROJECT_VERSION: \"1\"/CURRENT_PROJECT_VERSION: \"$((CI_BUILD_NUMBER + 100))\"/" project.yml
fi
xcodegen generate
