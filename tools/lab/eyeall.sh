#!/bin/bash
# eyeall.sh from to keys...: eyefit.ts for many people, JOBS (3) at a time, with the code in ROOT. Log: eyeall_<to>.log
S=/tmp/claude-0/s/339152170138/scratchpad; from=$1 to=$2; shift 2; : > $S/lab/eyeall_$to.log
printf '%s\n' "$@" | xargs -P ${JOBS:-3} -I{} bash -c "$S/lab/run.sh eyefit.ts $from $to {} > $S/lab/eyeall_${to}_{}.log 2>&1; echo {} done \$? >> $S/lab/eyeall_$to.log"
echo all done >> $S/lab/eyeall_$to.log
