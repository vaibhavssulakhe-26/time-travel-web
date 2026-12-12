#!/bin/sh
# Run all Stage checks once.
cd "$(dirname "$0")" || exit 1
rc=0
for f in $(find . -name '*.js' -not -path './node_modules/*'); do
  node --check "$f" || rc=1
done
python3 -m json.tool manifest.json >/dev/null || rc=1
node --test tests/*.test.js || rc=1
echo "check rc=$rc"
exit $rc
