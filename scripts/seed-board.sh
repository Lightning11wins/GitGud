#!/usr/bin/env bash
# GitGud, a fast client for GitHub issues and pull requests.
# Copyright (C) 2026  LightSys Technology Services, Inc.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Seeds one PR per PR-board scenario ("Board: ..." titles on board/* branches) into the sandbox repo.
# Needs a second collaborator's token in GITGUD_SANDBOX_TOKEN2 (the first account is the signed-in gh user).
# Safe to rerun: it first closes open "Board: " PRs and deletes their board/* branches.
set -u
R=${GITGUD_SANDBOX:-$(sed -n "s/^GITGUD_SANDBOX=//p" "$(dirname "$0")/../.env" 2>/dev/null)}
: "${R:?Failed to find the sandbox repo: set GITGUD_SANDBOX to owner/name (got empty)}"
T2=${GITGUD_SANDBOX_TOKEN2:-$(sed -n "s/^GITGUD_SANDBOX_TOKEN2=//p" "$(dirname "$0")/../.env" 2>/dev/null)}
: "${T2:?Failed to find the second account token: set GITGUD_SANDBOX_TOKEN2}"
api() { gh api "$@" 2>&1; }       # as the signed-in user (L)
apiH() { GH_TOKEN=$T2 gh api "$@" 2>&1; }  # as the second user (H)
pause() { sleep 1.2; }
# who <L|H> args...: run api as that user.
who() { local u=$1; shift; if [ "$u" = H ]; then apiH "$@"; else api "$@"; fi; }
TMP=${TMPDIR:-/tmp}

# Cleanup from earlier runs.
for n in $(api "repos/$R/pulls?state=open&per_page=100" -q '.[] | select(.title | startswith("Board: ")) | .number'); do
  api repos/$R/pulls/$n -X PATCH -f state=closed >/dev/null; pause
done
for b in $(api "repos/$R/git/matching-refs/heads/board/" -q '.[].ref'); do
  api "repos/$R/git/$b" -X DELETE >/dev/null; pause
done

MAIN=$(api repos/$R/git/ref/heads/main -q .object.sha)
[ ${#MAIN} -eq 40 ] || { echo "Failed to read main: $MAIN"; exit 1; }

# put <user> <branch> <path> <content> <message>: create or update a file on a branch.
put() {
  local sha; sha=$(who "$1" "repos/$R/contents/$3?ref=$2" -q .sha 2>/dev/null); [[ $sha =~ ^[0-9a-f]{40}$ ]] || sha=""
  local args=(-X PUT -f message="$5" -f content="$(printf '%s' "$4" | base64 -w0)" -f branch="$2")
  [ -n "$sha" ] && args+=(-f sha="$sha")
  who "$1" repos/$R/contents/$3 "${args[@]}" -q .commit.sha
}
# mk <user> <slug> <title> [draft]: branch board/<slug> + file board/<slug>.txt + PR. Sets N (number) and SHA (head).
mk() {
  local u=$1 slug=$2 title=$3 draft=${4:-false}
  who "$u" repos/$R/git/refs -f ref="refs/heads/board/$slug" -f sha="$MAIN" >/dev/null; pause
  put "$u" "board/$slug" "board/$slug.txt" $'line 1\nline 2\nline 3\n' "Add board/$slug.txt" >/dev/null; pause
  N=$(who "$u" repos/$R/pulls -f title="Board: $title" -f head="board/$slug" -f base=main -F draft=$draft -f body="Seeded scenario: $title." -q .number)
  [[ $N =~ ^[0-9]+$ ]] || { echo "Failed to open PR for $slug: $N"; exit 1; }
  SHA=$(who "$u" repos/$R/pulls/$N -q .head.sha); pause
  echo "#$N $slug ($u): $title"
}
# review <user> <pr> <event> <body> [path line comment]: submit a review, with an optional inline comment.
review() {
  local u=$1 pr=$2 ev=$3 body=$4 path=${5:-} line=${6:-} c=${7:-}
  local sha; sha=$(api repos/$R/pulls/$pr -q .head.sha)
  if [ -n "$path" ]; then
    printf '{"commit_id":"%s","event":"%s","body":"%s","comments":[{"path":"%s","line":%s,"side":"RIGHT","body":"%s"}]}' "$sha" "$ev" "$body" "$path" "$line" "$c" > "$TMP/r.json"
  else
    printf '{"commit_id":"%s","event":"%s","body":"%s"}' "$sha" "$ev" "$body" > "$TMP/r.json"
  fi
  who "$u" repos/$R/pulls/$pr/reviews --input "$TMP/r.json" >/dev/null; pause
}
firstcomment() { api "repos/$R/pulls/$1/comments?per_page=1" -q '.[0].id'; }
status() { # L's gh token cannot post statuses, so H always does.
  apiH repos/$R/statuses/$2 -f state=failure -f context=ci/board -f description="Seeded failure" >/dev/null; pause; }

# 1. H's draft PR.
mk H draft "H draft" true
# 2. L's PR; H requests changes with a body only.
mk L changes-requested "L PR, H requested changes"; review H $N REQUEST_CHANGES "Please rework this."
# 3. L's PR; H leaves an inline comment, unresolved.
mk L inline-open "L PR, H inline comment open"; review H $N COMMENT "One note." board/inline-open.txt 2 "Why line 2?"
# 4. L's PR conflicting with main.
CF=board/conflict.txt
put L main $CF $'a\nb\nc\n' "Seed conflict base" >/dev/null; pause
MAIN=$(api repos/$R/git/ref/heads/main -q .object.sha)
who L repos/$R/git/refs -f ref="refs/heads/board/conflict" -f sha="$MAIN" >/dev/null; pause
put L board/conflict $CF $'a\nbranch change\nc\n' "Change line 2 on branch" >/dev/null; pause
put L main $CF $'a\nmain change\nc\n' "Change line 2 on main" >/dev/null; pause
MAIN=$(api repos/$R/git/ref/heads/main -q .object.sha)
N=$(api repos/$R/pulls -f title="Board: L PR conflicts with main" -f head=board/conflict -f base=main -f body="Seeded scenario: conflict." -q .number); echo "#$N conflict (L)"; pause
# 5. L's PR with a failing status.
mk L failing-ci "L PR, failing CI"; status H $SHA
# 6. H's PR requesting L's review.
mk H review-requested "H PR, review requested from L"
H_LOGIN=$(apiH user -q .login); L_LOGIN=$(api user -q .login)
who H repos/$R/pulls/$N/requested_reviewers -f "reviewers[]=$L_LOGIN" >/dev/null; pause
# 7. H's PR; L has a pending review with one inline comment.
mk H pending-review "H PR, L review pending"
PRID=$(api repos/$R/pulls/$N -q .node_id)
RID=$(api graphql -f query='mutation($p:ID!){addPullRequestReview(input:{pullRequestId:$p}){pullRequestReview{id}}}' -f p="$PRID" -q .data.addPullRequestReview.pullRequestReview.id); pause
api graphql -f query='mutation($r:ID!){addPullRequestReviewThread(input:{pullRequestReviewId:$r,path:"board/pending-review.txt",line:2,side:RIGHT,body:"Pending thought"}){thread{id}}}' -f r="$RID" >/dev/null; pause
# 8. H's PR; L opens a thread, H replies.
mk H thread-replied "H PR, L thread with H reply"; review L $N COMMENT "A note." board/thread-replied.txt 2 "Question for H"
CID=$(firstcomment $N); apiH repos/$R/pulls/$N/comments/$CID/replies -f body="Answer from H" >/dev/null; pause
# 9. H's PR; L requests changes, H pushes a new commit.
mk H new-commits "H PR, new commits after L requested changes"; review L $N REQUEST_CHANGES "Please fix."
put H board/new-commits board/new-commits.txt $'line 1\nline 2 fixed\nline 3\n' "Address feedback" >/dev/null; pause
# 10. H's PR approved by L.
mk H ready "H PR approved by L"; review L $N APPROVE "LGTM"
# 11. H's PR approved by L, failing CI.
mk H approved-failing "H PR approved by L, failing CI"; review L $N APPROVE "LGTM"; status H $SHA
# 12. L's PR requesting H.
mk L requested-h "L PR, review requested from H"
who L repos/$R/pulls/$N/requested_reviewers -f "reviewers[]=$H_LOGIN" >/dev/null; pause
# 13. L's PR with H's EYES reaction.
mk L eyes "L PR, H reacted with eyes"
apiH repos/$R/issues/$N/reactions -f content=eyes >/dev/null; pause
# 14. L's PR approved by H.
mk L approved-by-h "L PR approved by H"; review H $N APPROVE "LGTM"
# 15. L's PR; H opens a thread, L replies.
mk L h-thread "L PR, H thread with L reply"; review H $N COMMENT "A note." board/h-thread.txt 2 "Question for L"
CID=$(firstcomment $N); api repos/$R/pulls/$N/comments/$CID/replies -f body="Answer from L" >/dev/null; pause
# 16. L's PR; H approved, then commented.
mk L approve-then-comment "L PR, H approved then commented"; review H $N APPROVE "LGTM"; sleep 2
review H $N COMMENT "One more thought."
