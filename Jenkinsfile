pipeline {
  agent any

  environment {
    COMPOSE_DIR = '/opt/prila'
    SERVICE = 'admin'
    IMAGE = 'prila-admin'
  }

  stages {
    stage('Pull') {
      steps {
        checkout scm
        sh 'git fetch origin main && git checkout main && git pull --ff-only origin main'
      }
    }

    stage('Build') {
      steps {
        script {
          // Built under its own tag, so a failed build leaves :latest and :previous exactly as they were.
          sh """
            MAPS_KEY=\$(grep -E '^VITE_GOOGLE_MAPS_KEY=' /opt/prila/env/admin.env 2>/dev/null | cut -d= -f2- || true)
            MAP_ID=\$(grep -E '^VITE_GOOGLE_MAP_ID=' /opt/prila/env/admin.env 2>/dev/null | cut -d= -f2- || true)
            docker build \\
              --build-arg VITE_API_BASE_URL=https://api.prila.in/api/v1 \\
              --build-arg VITE_GOOGLE_MAPS_KEY="\$MAPS_KEY" \\
              --build-arg VITE_GOOGLE_MAP_ID="\$MAP_ID" \\
              -t ${IMAGE}:candidate .
          """
          // The build worked. Remember both tags, then move them; post { failure } puts them back if we stop before Deploy.
          env.OLD_LATEST_ID = sh(script: "docker images -q --no-trunc ${IMAGE}:latest", returnStdout: true).trim()
          env.OLD_PREVIOUS_ID = sh(script: "docker images -q --no-trunc ${IMAGE}:previous", returnStdout: true).trim()
          env.TAGS_MOVED = 'true'
          if (env.OLD_LATEST_ID) {
            sh "docker tag ${IMAGE}:latest ${IMAGE}:previous"
          }
          sh """
            docker tag ${IMAGE}:candidate ${IMAGE}:latest
            docker rmi ${IMAGE}:candidate || true
          """
        }
      }
    }

    stage('Deploy') {
      steps {
        script { env.DEPLOYED = 'true' }
        dir("${COMPOSE_DIR}") {
          sh "docker compose up -d --no-deps --force-recreate ${SERVICE}"
        }
      }
    }

    stage('Health') {
      steps {
        script {
          def ok = false
          for (int i = 0; i < 30; i++) {
            def code = sh(
              script: 'curl -sf -o /dev/null -w "%{http_code}" http://admin/ || true',
              returnStdout: true
            ).trim()
            if (code == '200') {
              ok = true
              break
            }
            sleep 2
          }
          if (!ok) {
            error('Admin health check failed')
          }
        }
      }
    }
  }

  post {
    failure {
      script {
        if (env.DEPLOYED == 'true') {
          echo 'Deploy or Health failed — rolling back to previous image'
          sh """
            if docker image inspect ${IMAGE}:previous >/dev/null 2>&1; then
              docker tag ${IMAGE}:previous ${IMAGE}:latest
              cd ${COMPOSE_DIR} && docker compose up -d --no-deps --force-recreate ${SERVICE}
            else
              echo 'No previous image available for rollback'
            fi
          """
          return
        }
        // Failed before the swap: the old container is still running, so never touch containers here.
        if (env.TAGS_MOVED == 'true') {
          echo 'Failed before deploy — running container untouched, restoring the image tags'
          if (env.OLD_LATEST_ID) {
            sh "docker tag ${env.OLD_LATEST_ID} ${IMAGE}:latest"
          }
          if (env.OLD_PREVIOUS_ID) {
            sh "docker tag ${env.OLD_PREVIOUS_ID} ${IMAGE}:previous || true"
          }
          return
        }
        echo 'Failed before any image tag changed — running container and image tags untouched'
      }
    }
  }
}
