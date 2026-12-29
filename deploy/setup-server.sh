#!/usr/bin/env bash
# Prepares a fresh Ubuntu 26.04 server. Run it once, as root, from a checkout of this repository:
#
#   sudo deploy/setup-server.sh <domain> <email for Let's Encrypt> "<public SSH key for deploys>"
#
# The domain must already point here. Running it again is safe: it keeps the passwords it made.
set -euo pipefail

domain=${1:-}
email=${2:-}
deploy_key=${3:-}
root=/opt/inp-lab
repository=https://github.com/LefterisCoder/inp-lab.git
here=$(cd "$(dirname "$0")" && pwd)

usage() { echo "$1" >&2; echo 'usage: setup-server.sh <domain> <email> "<public SSH key>"' >&2; exit 2; }
[[ $EUID -eq 0 ]] || usage 'run this as root'
[[ $domain =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || usage 'the domain is missing or not a lower-case host name'
[[ $email == *@*.* && $email != *[[:space:]]* ]] || usage 'the email address is missing'
# One line of an ordinary key: anything before the type would be options for sshd.
[[ $deploy_key =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa)\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9@._-]+)?$ ]] || usage 'the public SSH key is missing'

echo '== packages'
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq docker.io docker-compose-v2 nginx certbot git jq curl openssl ufw unattended-upgrades >/dev/null
systemctl enable --now docker nginx >/dev/null

echo '== firewall: SSH, http and https only'
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo '== code and settings'
install -d -m 755 "$root"
[[ -d $root/app/.git ]] || git clone --quiet "$repository" "$root/app"

# What the domain leads to, and what the network cards say. A cloud may only show the first here.
own_addresses=$( {
  getent ahosts "$domain" | awk '{print $1}'
  ip -o address show scope global | awk '$2 !~ /^(docker|br-|veth)/ {sub("/.*", "", $4); print $4}'
} | sort -u | paste -sd, -)
[[ -n $(getent ahosts "$domain") ]] || { echo "$domain does not lead anywhere yet" >&2; exit 1; }

if [[ ! -f $root/.env ]]; then
  # The database keeps the password it first started with, so these are made once.
  (umask 077 && cat >"$root/.env" <<ENV
DOMAIN=$domain
ALLOWED_HOSTS=$domain
OWN_ADDRESSES=$own_addresses
IMAGE_PREFIX=ghcr.io/lefteriscoder/inp-lab
POSTGRES_PASSWORD=$(openssl rand -hex 24)
RABBITMQ_PASSWORD=$(openssl rand -hex 24)
CLIENT_KEY_SECRET=$(openssl rand -hex 32)
WORKERS=1
VISIT_COUNTER=
ENV
  )
  echo "   wrote $root/.env"
else
  echo "   kept $root/.env"
fi

echo '== the deploy user, who can do nothing but deploy'
install -m 755 -o root -g root "$here/deploy.sh" /usr/local/sbin/inp-lab-deploy
id deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
install -d -m 750 -o root -g deploy /home/deploy/.ssh
# Owned by root, so that nothing the deploy user runs can give the key more rights.
# shellcheck disable=SC2016 # sshd's shell expands it, not this one.
printf 'restrict,command="sudo /usr/local/sbin/inp-lab-deploy \\"$SSH_ORIGINAL_COMMAND\\"" %s\n' "$deploy_key" \
  >/home/deploy/.ssh/authorized_keys
chown root:deploy /home/deploy/.ssh/authorized_keys
chmod 640 /home/deploy/.ssh/authorized_keys
echo 'deploy ALL=(root) NOPASSWD: /usr/local/sbin/inp-lab-deploy' >/etc/sudoers.d/inp-lab-deploy
chmod 440 /etc/sudoers.d/inp-lab-deploy
visudo --check --quiet

echo '== nginx and its certificate'
install -d /var/www/letsencrypt
rm -f /etc/nginx/sites-enabled/default
sed "s/__DOMAIN__/$domain/g" "$here/nginx/acme.conf" >/etc/nginx/conf.d/inp-lab-acme.conf
nginx -t -q && systemctl reload nginx
certbot certonly --non-interactive --agree-tos --email "$email" --webroot --webroot-path /var/www/letsencrypt \
  --domain "$domain" --keep-until-expiring --deploy-hook 'systemctl reload nginx'
sed "s/__DOMAIN__/$domain/g" "$here/nginx/inp-lab.conf" >/etc/nginx/conf.d/inp-lab.conf
nginx -t -q && systemctl reload nginx

cat <<DONE

Ready. In the repository's settings on GitHub, under Secrets and variables > Actions:

  variable DEPLOY_HOST         $domain
  secret   DEPLOY_SSH_KEY      the private half of the key you gave this script
  secret   DEPLOY_KNOWN_HOSTS  $domain $(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)

The server's own addresses, which pages under test are kept away from: $own_addresses
Check that this is all of them. They are OWN_ADDRESSES in $root/.env.
DONE
