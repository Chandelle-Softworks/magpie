#!/usr/bin/env bash
# The plain Java tests, on any machine with a JDK: bash android/test/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
out=android/build/java-test
mkdir -p "$out"
# Android supplies org.json on the phone; a plain JVM needs a copy
json=$out/json.jar
[ -f "$json" ] || curl -fsSL -o "$json" https://repo1.maven.org/maven2/org/json/json/20240303/json-20240303.jar
case "$(uname -s)" in MINGW* | MSYS* | CYGWIN*) sep=';' ;; *) sep=: ;; esac
for t in Release OneDrive Pixels; do
  javac -encoding UTF-8 -cp "$json" -d "$out" "android/src/com/chandellesoftworks/magpie/$t.java" "android/test/${t}Test.java"
  java -cp "$out$sep$json" "com.chandellesoftworks.magpie.${t}Test"
done
