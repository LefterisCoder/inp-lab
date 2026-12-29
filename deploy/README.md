# Deployment

One server runs everything with Docker Compose, behind nginx. A push to `main` goes live by
itself once CI has passed.

```
push to main ──► CI: tests, then stores the images it tested on ghcr.io
                  └─► deploy.yml ──SSH──► inp-lab-deploy on the server
                                           ├─ downloads the images of that commit
                                           ├─ starts them and waits until all are healthy
                                           ├─ tests a sample page through https
                                           └─ goes back to the previous commit if any of it fails
```

## Setting it up

You need a server with **Ubuntu 26.04**, about 4 CPU cores and 8 GB of memory, and a domain or
subdomain that points to it. Dedicated cores give steadier results than shared ones.

1. **Make a key for deploys**, on your own computer. It gets no passphrase, since GitHub has to
   use it:

   ```sh
   ssh-keygen -t ed25519 -N '' -C github-deploy -f inp-lab-deploy
   ```

2. **Prepare the server.** Sign in to it and run:

   ```sh
   git clone https://github.com/LefterisCoder/inp-lab.git
   sudo inp-lab/deploy/setup-server.sh <domain> <your email> "<contents of inp-lab-deploy.pub>"
   ```

   This installs Docker, nginx and certbot, opens only SSH, http and https in the firewall, makes
   the passwords in `/opt/inp-lab/.env`, and gets a certificate that renews itself. The email
   address goes to Let's Encrypt and nowhere else.

   It ends with the server's own addresses. **Check that they are all there**: pages under test
   are kept away from exactly those.

3. **Tell GitHub**, in the repository's settings under Secrets and variables > Actions. The script
   prints the values:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `DEPLOY_HOST` | the domain |
   | Secret | `DEPLOY_SSH_KEY` | the whole file `inp-lab-deploy`, without `.pub` |
   | Secret | `DEPLOY_KNOWN_HOSTS` | the line the script printed |

   Then delete `inp-lab-deploy` from your computer. Until `DEPLOY_HOST` exists, nothing deploys.

4. **Make the three images public**, once: `inp-lab-api`, `inp-lab-worker` and `inp-lab-web`,
   under Packages on your GitHub profile. New ones start out private, and the server has no
   password to download them with.

5. **Deploy**: run the *Deploy* workflow by hand with the commit id that is on `main`, or push.

6. **Tell Google the site exists**, for free. In
   [Search Console](https://search.google.com/search-console), add the domain, prove it is yours
   with the DNS record it shows, and submit `https://<domain>/sitemap.xml` under Sitemaps. After
   some days it shows which searches lead here.

7. **Count visits**, if you want to know whether anyone comes. Make a free account at
   [GoatCounter](https://www.goatcounter.com/), choose a code, and put the address that goes with
   it in `/opt/inp-lab/.env`:

   ```sh
   VISIT_COUNTER=https://<your code>.goatcounter.com/count
   ```

   Then deploy the live commit again. Besides pages it counts `test-started-page` and
   `test-started-sample`; the first says best whether people really use the site. It uses no
   cookies and is never told the address of a report.

## Day to day

| To | Do |
|---|---|
| Go back to an older version | Run the *Deploy* workflow with that commit's id |
| See what is live | `cat /opt/inp-lab/live` |
| Read the logs | `sudo docker logs --tail 100 inp-lab-api-1`, or `-worker-1`, `-web-1` |
| Change a setting | Edit `/opt/inp-lab/.env`, then deploy the live commit again |
| Update nginx or the deploy script | Run `setup-server.sh` again from an updated checkout; it keeps the passwords |

`.env.example` explains the settings. Do not change `POSTGRES_PASSWORD` there alone: the
database keeps the one it first started with.

## Good to know

- **Going back does not undo database changes.** A migration may add things, but must not remove
  or rename what the version before it uses.
- **A test under way when a deploy starts** is begun again once, by the new version.
- **There are no backups.** Runs are deleted after 30 days anyway.
- **The deploy key can only deploy.** The server ignores what it is asked to run, takes a commit
  id, and accepts only commits on `main`. Whoever can push to `main` decides what runs there.
- **Visits to tested sites come from this server's address.** The hosting provider may pass on a
  complaint about one. The daily limit per visitor keeps that rare, not impossible.

## Tests

`deploy/test/run.sh` tries a bad release, the nginx configuration and the production Compose
file, without a server. CI runs it. The certificate and the SSH connection are only ever tested
for real.
