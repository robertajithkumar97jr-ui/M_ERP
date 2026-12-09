sudo apt-get update
cd .ssh
ls
nano authorized_keys
nano ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
chmod 700 ~/.ssh
hostname
hostname -I
sudo apt update
sudo apt install -y openjdk-21-jre fontconfig git curl wget ca-certificates
java --version
sudo mkdir -p /etc/apt/keyrings
sudo wget -O /etc/apt/keyrings/jenkins-keyring.asc https://pkg.jenkins.io/debian-stable/jenkins.io-2026.key
echo "deb [signed-by=/etc/apt/keyrings/jenkins-keyring.asc] https://pkg.jenkins.io/debian-stable binary/" | sudo tee /etc/apt/sources.list.d/jenkins.list > /dev/null
sudo apt update
sudo apt install -y jenkins
sudo systemctl enable --now jenkins
sudo systemctl status jenkins --no-pager
sudo ss -lntp | grep 8080
sudo cat /var/lib/jenkins/secrets/initialAdminPassword
sudo apt update
sudo apt install -y docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo docker --version
sudo docker compose version
sudo usermod -aG docker jenkins
sudo systemctl restart jenkins
id jenkins
sudo -u jenkins -H docker ps
chmod 777 /var/run/docker.sock
sudo apt install -y ansible
ansible --version
sudo -u jenkins -H ansible --version
mkdir -p ~/.ssh
chmod 700 ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/merp_jenkins_key -C "merp-jenkins-deployment"
cat ~/.ssh/merp_jenkins_key.pub
mkdir -p ~/.ssh
chmod 700 ~/.ssh
nano ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
ssh-keyscan -t ed25519 MANAGED_NODE_PRIVATE_IP > /tmp/merp-known-host
ssh-keygen -lf /tmp/merp-known-host
sudo install -d -m 700 -o jenkins -g jenkins /var/lib/jenkins/.ssh
sudo touch /var/lib/jenkins/.ssh/known_hosts
sudo tee -a /var/lib/jenkins/.ssh/known_hosts < /tmp/merp-known-host > /dev/null
sudo chown jenkins:jenkins /var/lib/jenkins/.ssh/known_hosts
sudo chmod 600 /var/lib/jenkins/.ssh/known_hosts
cat ~/.ssh/merp_jenkins_key
mkdir -p ansible
cd ansible
ls
nano inventory.ini
nano ansible.cfg
ls
nano install-docker.yml
nano deploy-merp.yml
nano Jenkinsfile
git status
ssh -i "jenerp.pem" ubuntu@13.233.58.174
cd ..
ssh -i "jenerp.pem" ubuntu@13.233.58.174
exit
ls
ls -
ls -a
cd .ssh
ls
nano authorized_keys
exit
