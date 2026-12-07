#!/usr/bin/env bash
# Create or update the "software-factory" pipeline job on a Jenkins controller and start a build.
# Credentials come from the environment and are never printed:
#   JENKINS_URL (default http://127.0.0.1:8080), JENKINS_USER, JENKINS_API_TOKEN
#   JENKINS_GIT_CREDENTIALS_ID  id of a Jenkins credential that can read the GitHub repository
#   CI_BRANCH                   branch to build (default */feat/foundation-m0-m3)
set -euo pipefail
cd "$(dirname "$0")"
: "${JENKINS_USER:?set JENKINS_USER}" "${JENKINS_API_TOKEN:?set JENKINS_API_TOKEN}"
: "${JENKINS_GIT_CREDENTIALS_ID:?set JENKINS_GIT_CREDENTIALS_ID}"
url="${JENKINS_URL:-http://127.0.0.1:8080}"
job="${JENKINS_JOB:-software-factory}"
branch="${CI_BRANCH:-*/feat/foundation-m0-m3}"
auth=(-u "$JENKINS_USER:$JENKINS_API_TOKEN")
config="$(sed -e "s#__CREDENTIALS_ID__#${JENKINS_GIT_CREDENTIALS_ID}#" -e "s#__BRANCH__#${branch}#" jenkins-job.xml)"
if curl -sf "${auth[@]}" -o /dev/null "$url/job/$job/config.xml"; then
  curl -sf "${auth[@]}" -X POST -H 'Content-Type: application/xml' --data-binary "$config" "$url/job/$job/config.xml"
  echo "updated job $job"
else
  curl -sf "${auth[@]}" -X POST -H 'Content-Type: application/xml' --data-binary "$config" "$url/createItem?name=$job"
  echo "created job $job"
fi
curl -sf "${auth[@]}" -X POST "$url/job/$job/build" && echo "build queued: $url/job/$job/"
