pipeline {
    agent {
    	label 'windows-docker'
   }

    options {
        timestamps()
        disableConcurrentBuilds()
        skipDefaultCheckout(true)
        buildDiscarder(logRotator(numToKeepStr: '15'))
        timeout(time: 60, unit: 'MINUTES')
    }

    triggers {
        githubPush()
    }

    environment {
        DOCKERHUB_USER = 'ajithajima'
        FRONTEND_IMAGE = 'ajithajima/merp-frontend'
        BACKEND_IMAGE = 'ajithajima/merp-backend'
        IMAGE_TAG = "${env.BUILD_NUMBER}"
        TRIVY_CACHE_DIR = 'C:\\Trivy\\cache'
        CONTROL_NODE = '13.206.190.29'
        DEPLOY_DIR = '/home/ubuntu/merp-control'
    }

    stages {
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Environment Verification') {
            steps {
                bat 'whoami'
                bat 'git --version'
                bat 'docker --version'
                bat 'docker info'
                bat 'trivy --version'
                bat 'node --version'
                bat 'npm --version'
                bat 'python --version'
                bat 'ssh -V'
                bat 'if not exist "%TRIVY_CACHE_DIR%" mkdir "%TRIVY_CACHE_DIR%"'
            }
        }

        stage('Frontend Build & Test') {
            steps {
                dir('frontend') {
                    bat 'call npm ci'
                    bat 'call npm run lint --if-present'
                    bat 'call npm test --if-present'
                    bat 'call npm run build'
                }
            }
        }

        stage('Docker Build') {
            steps {
                bat 'docker build --pull -t %FRONTEND_IMAGE%:%IMAGE_TAG% ./frontend'
                bat 'docker build --pull -t %BACKEND_IMAGE%:%IMAGE_TAG% ./backend'
            }
        }

        stage('Backend Validation') {
            steps {
                bat 'docker run --rm --entrypoint python %BACKEND_IMAGE%:%IMAGE_TAG% -m pip check'

                bat 'docker run --rm --entrypoint python %BACKEND_IMAGE%:%IMAGE_TAG% -m compileall -q app'

                bat '''
                    docker run --rm --entrypoint python %BACKEND_IMAGE%:%IMAGE_TAG% -c "import fastapi, starlette, pydantic, fastapi_mail, multipart, jwt, weasyprint, sqlalchemy, asyncpg, redis; print('Backend imports successful')"
                '''

                bat '''
                    docker run --rm --entrypoint python %BACKEND_IMAGE%:%IMAGE_TAG% -c "import jwt; key='temporary-test-key-for-validation-only'; token=jwt.encode({'sub':'test-user'},key,algorithm='HS256'); assert jwt.decode(token,key,algorithms=['HS256'])['sub']=='test-user'; print('JWT validation successful')"
                '''

                bat '''
                    docker run --rm --entrypoint python %BACKEND_IMAGE%:%IMAGE_TAG% -c "from weasyprint import HTML; pdf=HTML(string='MERP PDF Test').write_pdf(); assert pdf.startswith(bytes([37,80,68,70])); print('PDF generation successful')"
                '''
            }
        }

        stage('Trivy Scan') {
            steps {
                bat 'trivy image --cache-dir "%TRIVY_CACHE_DIR%" --scanners vuln --severity HIGH,CRITICAL --exit-code 0 %FRONTEND_IMAGE%:%IMAGE_TAG%'

                bat 'trivy image --cache-dir "%TRIVY_CACHE_DIR%" --scanners vuln --severity CRITICAL --exit-code 1 %FRONTEND_IMAGE%:%IMAGE_TAG%'

                bat 'trivy image --cache-dir "%TRIVY_CACHE_DIR%" --scanners vuln --severity HIGH,CRITICAL --exit-code 0 %BACKEND_IMAGE%:%IMAGE_TAG%'

                bat 'trivy image --cache-dir "%TRIVY_CACHE_DIR%" --scanners vuln --severity CRITICAL --exit-code 1 %BACKEND_IMAGE%:%IMAGE_TAG%'
            }
        }

        stage('Push to Docker Hub') {
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'dockerhub-credentials',
                        usernameVariable: 'DH_USER',
                        passwordVariable: 'DH_PASS'
                    )
                ]) {
                    script {
                        try {
                            bat '''
                                @echo off
                                python -c "import os, subprocess; subprocess.run(['docker','login','-u',os.environ['DH_USER'],'--password-stdin'],input=os.environ['DH_PASS'],text=True,check=True)"
                            '''

                            bat 'docker push %FRONTEND_IMAGE%:%IMAGE_TAG%'
                            bat 'docker push %BACKEND_IMAGE%:%IMAGE_TAG%'
                        } finally {
                            bat 'docker logout'
                        }
                    }
                }
            }
        }

        stage('Deploy with Ansible') {
            steps {
                withCredentials([
                    sshUserPrivateKey(
                        credentialsId: 'aws-control-node-ssh',
                        keyFileVariable: 'SSH_KEY',
                        usernameVariable: 'SSH_USER'
                    )
                ]) {
                    bat '''
                        @echo off
                        for /f "delims=" %%i in ('whoami') do icacls "%SSH_KEY%" /grant:r "%%i:(R)"
                        if errorlevel 1 exit /b 1
                        icacls "%SSH_KEY%" /inheritance:r
                        if errorlevel 1 exit /b 1
                    '''

                    bat '''
                        ssh -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes %SSH_USER%@%CONTROL_NODE% "mkdir -p %DEPLOY_DIR%/ansible %DEPLOY_DIR%/nginx %DEPLOY_DIR%/scripts && test -s %DEPLOY_DIR%/.env && test -s %DEPLOY_DIR%/inventory.ini"
                    '''

                    bat '''
                        scp -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes Deployment/docker-compose.yml %SSH_USER%@%CONTROL_NODE%:%DEPLOY_DIR%/docker-compose.yml
                    '''

                    bat '''
                        scp -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes Deployment/nginx/nginx.conf %SSH_USER%@%CONTROL_NODE%:%DEPLOY_DIR%/nginx/nginx.conf
                    '''

                    bat '''
                        scp -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes Deployment/scripts/init_db.sql %SSH_USER%@%CONTROL_NODE%:%DEPLOY_DIR%/scripts/init_db.sql
                    '''

                    bat '''
                        scp -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes Deployment/ansible/deploy.yml %SSH_USER%@%CONTROL_NODE%:%DEPLOY_DIR%/ansible/deploy.yml
                    '''

                    bat '''
                        ssh -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes %SSH_USER%@%CONTROL_NODE% "cd %DEPLOY_DIR% && ansible-playbook -i inventory.ini ansible/deploy.yml --syntax-check -e image_tag=%IMAGE_TAG%"
                    '''

                    bat '''
                        ssh -i "%SSH_KEY%" -o BatchMode=yes -o StrictHostKeyChecking=yes %SSH_USER%@%CONTROL_NODE% "cd %DEPLOY_DIR% && ansible-playbook -i inventory.ini ansible/deploy.yml -e image_tag=%IMAGE_TAG%"
                    '''
                }
            }
        }
    }

    post {
        success {
            echo "MERP deployment completed: Build #${env.BUILD_NUMBER}"
        }

        failure {
            echo 'MERP pipeline failed. Check the stage logs.'
        }

        always {
            cleanWs()
        }
    }
}
