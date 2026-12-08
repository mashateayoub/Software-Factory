// Jenkins pipeline. The agent only needs git and docker: everything runs in containers (ci/run-ci.sh).
pipeline {
  // Any agent with git + Docker. The local controller has no executors; its one agent only takes
  // jobs that ask for its label, so name it here alongside a generic 'docker' label.
  agent { label 'docker || launchdeck-docker' }
  options {
    timeout(time: 30, unit: 'MINUTES')
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }
  stages {
    stage('CI') {
      steps {
        sh 'ci/run-ci.sh'
      }
    }
  }
}
