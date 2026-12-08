#!/usr/bin/env bash
# Create or update the "software-factory" pipeline job on a Jenkins controller and start a build.
#
# Secrets are read from an env file you create yourself (never passed on the command line, never
# printed): ${JENKINS_ENV_FILE:-~/.config/software-factory/jenkins.env}, mode 600, containing
#   JENKINS_USER=...          a Jenkins user
#   JENKINS_API_TOKEN=...     that user's API token (Jenkins → user → Security → API Token)
#   GITHUB_USER=...           optional: GitHub account that can read the repository
#   GITHUB_TOKEN=...          optional: a fine-grained token with read-only Contents access to it
# With GITHUB_USER/GITHUB_TOKEN set, the script stores them in Jenkins as the credential
# JENKINS_GIT_CREDENTIALS_ID (default github-software-factory) if it does not exist yet.
# Other settings: JENKINS_URL (default http://127.0.0.1:8080), JENKINS_JOB, CI_BRANCH (default */main).
set -euo pipefail
cd "$(dirname "$0")"

env_file="${JENKINS_ENV_FILE:-$HOME/.config/software-factory/jenkins.env}"
if [ -f "$env_file" ]; then
  if [ -n "$(find "$env_file" -perm /077)" ]; then
    echo "refusing to read $env_file: it is readable by other users (chmod 600 it)" >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1090
  . "$env_file"
  set +a
fi
: "${JENKINS_USER:?set JENKINS_USER (in $env_file)}" "${JENKINS_API_TOKEN:?set JENKINS_API_TOKEN (in $env_file)}"
url="${JENKINS_URL:-http://127.0.0.1:8080}"
job="${JENKINS_JOB:-software-factory}"
branch="${CI_BRANCH:-*/main}"
cred="${JENKINS_GIT_CREDENTIALS_ID:-github-software-factory}"

# Basic auth via a curl config on its own file descriptor (stdin stays free for request bodies),
# so the token never appears in the process list.
# exists URL: a quiet existence check (a 404 is an answer, not an error to print).
exists() { curl -sf -o /dev/null -K <(printf 'user = "%s:%s"\n' "$JENKINS_USER" "$JENKINS_API_TOKEN") "$1"; }
jc() { curl -sSf -K <(printf 'user = "%s:%s"\n' "$JENKINS_USER" "$JENKINS_API_TOKEN") "$@"; }

jc -o /dev/null "$url/whoAmI/api/json" || { echo "cannot authenticate to $url as $JENKINS_USER" >&2; exit 1; }

store="$url/credentials/store/system/domain/_"
if exists "$store/credential/$cred/api/json"; then
  echo "credential $cred: exists"
elif [ -n "${GITHUB_TOKEN:-}" ]; then
  : "${GITHUB_USER:?set GITHUB_USER together with GITHUB_TOKEN}"
  CRED="$cred" python3 -c 'import json, os
e = os.environ
print(json.dumps({"": "0", "credentials": {
    "scope": "GLOBAL", "id": e["CRED"], "username": e["GITHUB_USER"], "password": e["GITHUB_TOKEN"],
    "description": "Software Factory: read the GitHub repository",
    "$class": "com.cloudbees.plugins.credentials.impl.UsernamePasswordCredentialsImpl"}}))' \
    | jc -o /dev/null -X POST --data-urlencode json@- "$store/createCredentials"
  echo "credential $cred: created"
else
  echo "credential $cred does not exist: set GITHUB_USER and GITHUB_TOKEN in $env_file" >&2
  exit 1
fi

config="$(sed -e "s#__CREDENTIALS_ID__#${cred}#" -e "s#__BRANCH__#${branch}#" jenkins-job.xml)"
if exists "$url/job/$job/config.xml"; then
  jc -X POST -H 'Content-Type: application/xml' --data-binary "$config" "$url/job/$job/config.xml"
  echo "job $job: updated"
else
  jc -X POST -H 'Content-Type: application/xml' --data-binary "$config" "$url/createItem?name=$job"
  echo "job $job: created"
fi
jc -X POST "$url/job/$job/build" && echo "build queued: $url/job/$job/"
