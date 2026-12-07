// Jenkins pipeline. The agent only needs git and docker: everything runs in containers (ci/run-ci.sh).
pipeline {
  agent any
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
