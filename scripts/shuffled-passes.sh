#!/usr/bin/env bash
# Runs a Turborepo test task several times, each pass in another random
# order (.github/workflows/verify.yml): a test that passes only after
# another, or only now and then, fails a pass. Each pass's seed is printed;
# a pass that fails is named by its seed, with the command that plays that
# order again. Every pass runs, whatever the ones before did, and the
# script fails if one did.
#
#   scripts/shuffled-passes.sh <passes> <first seed> <task> <tests|files>
#   scripts/shuffled-passes.sh 10 47412209289 test tests
#   scripts/shuffled-passes.sh 3 1 test:integration:app files
#
# tests: the files and the tests inside each in another order. files: the
# files alone, each keeping its tests in their order, for suites whose
# file tells one story step by step (the integration tests). Pass n takes
# the seed <first seed> + n - 1.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

if [[ "$#" -ne 4 ]]; then
  echo "usage: scripts/shuffled-passes.sh <passes> <first seed> <task> <tests|files>" >&2
  exit 2
fi
passes="$1"
first="$2"
task="$3"
case "$4" in
  tests) shuffle="--sequence.shuffle" ;;
  files) shuffle="--sequence.shuffle.files" ;;
  *)
    echo "the order is tests or files, got: $4" >&2
    exit 2
    ;;
esac
# Read as numbers below: digits only, so that nothing in them is run, and
# no leading zero, which bash reads as octal: 010 would play 8 passes, and
# 08, no number to it, none at all.
whole_number() {
  [[ "$1" =~ ^(0|[1-9][0-9]{0,14})$ ]]
}
if ! whole_number "$passes" || [[ "$passes" -lt 1 ]]; then
  echo "passes is a whole number from 1, with no leading zero, got: $passes" >&2
  exit 2
fi
if ! whole_number "$first"; then
  echo "the first seed is a whole number of at most 15 digits, with no leading zero, got: $first" >&2
  exit 2
fi
if ! [[ "$task" =~ ^[a-z][a-z:]*$ ]]; then
  echo "the task is a Turborepo task's name, got: $task" >&2
  exit 2
fi

failed=()
for ((pass = 1; pass <= passes; pass++)); do
  seed=$((first + pass - 1))
  echo "Pass $pass of $passes, $task, $4 shuffled, seed $seed"
  started="$(date +%s)"
  status=0
  # --only: the task alone, not the type checks it waits for elsewhere.
  # --force: nothing replayed from a cache. --continue: every package.
  pnpm exec turbo run "$task" --only --force --continue --output-logs=errors-only \
    -- "$shuffle" --sequence.seed="$seed" || status=$?
  took=$(($(date +%s) - started))
  if [[ "$status" -eq 0 ]]; then
    result="passed"
  else
    result="failed"
    failed+=("$seed")
    if [[ "${GITHUB_ACTIONS:-}" = "true" ]]; then
      echo "::error title=$task, seed $seed::pass $pass failed: pnpm exec turbo run $task --only --force -- $shuffle --sequence.seed=$seed"
    fi
  fi
  echo "Pass $pass of $passes, seed $seed: $result in ${took}s"
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    if [[ "$pass" -eq 1 ]]; then
      printf '| %s: pass | seed | result | seconds |\n|---|---|---|---|\n' "$task" >>"$GITHUB_STEP_SUMMARY"
    fi
    printf '| %s | %s | %s | %s |\n' "$pass" "$seed" "$result" "$took" >>"$GITHUB_STEP_SUMMARY"
  fi
done

if [[ "${#failed[@]}" -gt 0 ]]; then
  echo "$task failed with the seeds: ${failed[*]}. One order again:" >&2
  echo "  pnpm exec turbo run $task --only --force -- $shuffle --sequence.seed=${failed[0]}" >&2
  exit 1
fi
echo "$task passed $passes times, each in another order."
