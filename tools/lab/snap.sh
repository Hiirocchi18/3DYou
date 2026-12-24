#!/bin/bash
# snap.sh name [port]: copies the code of the checkout to snap/<name>, so that runs and pictures are not disturbed by
# anybody's edits. With a port it also serves that copy (kept running, later calls only renew the files).
# Then: ROOT=$S/snap/<name> ./run.sh ..., and PORT=<port> for match.cjs, run.cjs, faces.sh, bodies.sh, matchall.sh
S=/tmp/claude-0/s/339152170138/scratchpad; name=$1; port=$2; to=$S/snap/$name
mkdir -p $to; cd /home/user/3DYou || exit 1
for d in src vendor; do
  mkdir -p $to/$d; cp -au $d/. $to/$d/
  # files that are gone
  (cd $to/$d && find . -type f) | while read -r f; do [ -e "$d/$f" ] || rm -f "$to/$d/$f"; done
done
cp -au index.html vite.config.ts tsconfig*.json package.json $to/
[ -e $to/node_modules ] || ln -s /home/user/3DYou/node_modules $to/node_modules
[ -e $to/public ] || ln -s /home/user/3DYou/public $to/public
[ -z "$port" ] && exit 0
if curl -s -o /dev/null --max-time 5 http://localhost:$port/src/dev/scan.html; then echo "renewed, served on $port"; exit 0; fi
cat > $to/lab.config.mts <<C
import base from './vite.config'
export default { ...base, root: '$to', cacheDir: '$S/snap/cache-$name', resolve: { ...(base as any).resolve, preserveSymlinks: true },
  server: { ...(base as any).server, port: $port, strictPort: true, hmr: false, watch: { ignored: ['**/public/**', '**/node_modules/**'] }, fs: { allow: ['$to', '/home/user/3DYou', '$S/lab', '$S/photos', '$S/build'] } } }
C
cd $to && (nohup npx vite --config lab.config.mts > $S/snap/$name.log 2>&1 &)
for i in $(seq 1 30); do sleep 0.5; curl -s -o /dev/null --max-time 2 http://localhost:$port/src/dev/scan.html && break; done; echo "served on $port"
