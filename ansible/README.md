# Installing Vitrine with Ansible

The `vitrine` role installs Vitrine for one user per host: the same install `./install.sh` makes, plus what differs per machine. It runs `install.sh` for the shared steps, so both ways install the same thing.

```bash
./deploy                    # this machine, from this checkout (inventory host "local")
./deploy --check --diff     # what would change, changing nothing
./deploy -l server          # a host from inventory.yml, over SSH
./deploy system -K          # optional, Linux, sudo: ffmpeg, Chromium's libraries, linger
```

`./deploy` runs `ansible-playbook` with `ansible/ansible.cfg` and passes every option on. The machine running it needs `ansible-core` (tested with 2.20; only `ansible.builtin` modules, no collections) and the vault password. A remote host needs Python 3, git, and curl and unzip if Bun is to be installed.

## Layout

| Path | What |
|---|---|
| `ansible.cfg` | Inventory, roles and the vault password script |
| `inventory.yml` | `local` (this checkout, never cloned or updated) and a commented SSH host |
| `site.yml` | The `vitrine` role on every host |
| `system.yml` | Optional root play: packages, Chromium's system libraries, linger |
| `group_vars/all/vars.yml` | Settings for every host; maps the vault's secrets to the role's |
| `group_vars/all/vault.yml` | The secrets, encrypted; not in the repository (`vault.yml.example` lists the variables) |
| `roles/vitrine/` | The role: `defaults/` (settings), `tasks/`, `templates/` (`secrets.env`, the backup's units) |
| `vault-password.sh` | Prints the vault password |
| `check-vault.sh` | Fails when a vault file is present and not encrypted; CI runs it |

## Who does what

| Step | Done by |
|---|---|
| Bun (into `~/.bun` when none is found), the checkout at `vitrine_version` on other hosts, the data folder, `secrets.env`, the tailnet address and `tailscale serve`, the kind of computer (`vitrine_kind`), lingering where the user may turn it on (`vitrine_linger`), the nightly backup's timer (`vitrine_backup_nightly`) | The role |
| Build (only when the sources changed), the `vitrine` link, skills, the `CLAUDE.md` block, the hooks in `settings.json`, `config.json`, the launchd or systemd services (server and session daemon) | `install.sh --yes`, run by the role (`--yes`: it asks nothing before changing the person's setup). Each `changed:` line it prints makes the task changed; under `--check` it runs with `--dry-run` |

A second run with nothing new reports `changed=0`.

## Settings

Role variables, set per host in `inventory.yml` or for all in `group_vars/all/vars.yml`. Booleans may be given as `-e name=false`.

| Variable | Default | Meaning |
|---|---|---|
| `vitrine_state` | `present` | `absent` runs `install.sh --uninstall`; data is kept |
| `vitrine_user_home` | the user's `$HOME` | Set it when the role runs through `become_user` |
| `vitrine_kind` | `own` | `server` sets Vitrine's setting This computer to A server (`vitrine settings set thisComputer server`): agents hear from `vitrine presence` that nobody sits at it. A `--check` run does not show this step. `own` leaves the setting alone, also one that an earlier run set: `vitrine settings set thisComputer auto` puts it back. Vitrine refuses the change inside a Claude Code session, so a deploy of the computer itself with `server` is run from your own terminal |
| `vitrine_clone` | `true` | Clone or update the checkout; `false` leaves `vitrine_dir` as it is |
| `vitrine_repo` | `https://github.com/hexrw/vitrine.git` | Where the checkout is cloned from. A private fork: the host needs read access to it |
| `vitrine_version` | `main` | Branch, tag or commit; pin a tag or commit for a fixed version |
| `vitrine_dir` | `~/vitrine` | The checkout |
| `vitrine_data_dir` | `<vitrine_dir>/data` | Database, files, `config.json`, `secrets.env`. Elsewhere, `<vitrine_dir>/data` links to it |
| `vitrine_data_mode` | `0700` | Mode of the data folder |
| `vitrine_bin_dir` | `~/.local/bin` | Where `vitrine` is linked |
| `vitrine_claude_dir` | `~/.claude` | Claude Code's folder: skills, `CLAUDE.md` and the hooks in `settings.json` |
| `vitrine_xdg_config_home` | `""` | Linux: an absolute path passed to `install.sh` as `XDG_CONFIG_HOME`, so the systemd units go to its `systemd/user`. Set it where the user's own shell sets the variable, so a deploy and an install by hand use one folder; empty passes nothing (`~/.config`) |
| `vitrine_host` / `vitrine_port` | `127.0.0.1` / `4747` | Where the server listens |
| `vitrine_url` | `""` | Address agents print; empty is `http://localhost:<port>`, or the tailnet one |
| `vitrine_allowed_hosts` | `[]` | More host names the server answers to, behind a proxy of your own that passes another name through |
| `vitrine_build` | `true` | `false` is `--no-build` |
| `vitrine_service` | `true` | `false` is `--no-service` (no server, no session daemon) |
| `vitrine_sessions` | `true` | The session daemon's own service; `false` is `--no-sessions` |
| `vitrine_restart_sessions` | `false` | `true` is `--restart-sessions`: restarts the session daemon on this run, so it runs the new build. Its running sessions end and come back sleeping. Without it, the daemon restarts only when its unit or protocol changed or it is not running |
| `vitrine_linger` | `true` where `vitrine_kind` is `server` | Linux: turn lingering on for the user, without which systemd stops their services at the last logout and starts none at boot. Done as the user, which many systems allow; where this one does not, the run goes on and says so, and `./deploy system -K` does it as root |
| `vitrine_instructions` | `true` | `false` is `--no-instructions` |
| `vitrine_hooks` | `true` | `false` is `--no-hooks`: `settings.json` is left alone |
| `vitrine_classifier_model` | `""` | Model that picks a session's task type; empty is `haiku`, `off` turns the classifier off |
| `vitrine_install_bun` | `true` | Install Bun when none is found |
| `vitrine_bun_version` | `devDependencies.bun` of this checkout's `package.json` | The Bun it installs. It only runs `install.sh`: the build uses the pinned Bun, which `bun install` fetches |
| `vitrine_path` | the user's `PATH`, then `~/.bun/bin`, `~/.local/bin`, Homebrew, `/usr/local/bin` | Where `bun`, `node` and `ffmpeg` are looked up; the server keeps the folders found |
| `vitrine_tailscale_serve` | `false` | Serve the board on the tailnet over HTTPS, to read: `tailscale serve` cannot send the board token, so nothing is changed through it. Leave it `false` where Vitrine's own Remote access is to be used ([docs/remote.md](../docs/remote.md)): that serves port 443 itself and refuses to turn on while the port serves anything. A run with `false` never touches what is served, so after an earlier run with `true`, `tailscale serve --https=443 off` on that machine frees the port. The user must be Tailscale's operator (`sudo tailscale set --operator=USER`; a machine has one) |
| `vitrine_tailscale_https_port` | `443` | One per user on a shared machine |
| `vitrine_backup_nightly` | `false` | Linux with systemd: back the whole store up to one archive every night at about 03:30 (`vitrine-backup.timer`, a systemd user timer that runs `vitrine backup`). A night the machine was off is made up for when it starts. `false` takes the timer away again and leaves the backups |
| `vitrine_backup_keep` | `7` | How many of them stay, the newest. Each holds every stored file, videos too, so the disk needs room for one more than this |
| `vitrine_backup_dir` | `~/vitrine-backups` | The folder they go to (mode 0700), outside the checkout and the data folder |
| `vitrine_github_token`, `vitrine_gitlab_token`, `vitrine_gitlab_url`, `vitrine_jira_url`, `vitrine_jira_email`, `vitrine_jira_token`, `vitrine_board_token` | `""` | Secrets; here they come from the vault |
| `vitrine_jira_sites` | `[]` | More Jira sites, each `{label, url, email, token}`; written as `VITRINE_JIRA_<LABEL>_URL`, `_EMAIL` and `_TOKEN`. A label is letters and digits. Here they come from the vault |
| `vitrine_gitlab_hosts` | `[]` | More GitLab hosts, each `{label, url, token}`; written as `VITRINE_GITLAB_<LABEL>_URL` and `_TOKEN`. Here they come from the vault |

`system.yml` has its own: `vitrine_system_packages` (`[ffmpeg]`), `vitrine_chromium_deps` (`true`, Debian and Ubuntu) and `vitrine_linger_users` (the connecting user).

## Secrets

| Step | Where |
|---|---|
| Kept | `group_vars/all/vault.yml`, encrypted, outside the repository: keep the real file elsewhere and copy it into `ansible/group_vars/all/` before a deploy (it is in `.gitignore`); `vault.yml.example` lists the `vault_vitrine_*` variables (below) |
| Mapped | `group_vars/all/vars.yml`: `vitrine_github_token: "{{ vault_vitrine_github_token }}"` and so on; the two lists default to none when the vault has no such variable |
| Written | `<data>/secrets.env`, mode 0600, only the ones that are set. The task is `no_log`, so no value reaches the output, even with `--diff` |
| Read | `src/core/secrets.ts`, at each use, so a changed secret needs no restart. A variable in the environment wins over the file. `vitrine doctor` lists which are set and where from, never the values |

What `vault.yml` holds, decrypted (every variable is optional; one without a value writes nothing):

```yaml
vault_vitrine_github_token: ""
vault_vitrine_gitlab_token: ""
vault_vitrine_gitlab_url: ""      # the GitLab host of vault_vitrine_gitlab_token; "" is gitlab.com
vault_vitrine_jira_url: ""        # one Jira site: https://<site>.atlassian.net
vault_vitrine_jira_email: ""
vault_vitrine_jira_token: ""
vault_vitrine_board_token: ""
vault_vitrine_jira_sites:         # more Jira sites, each with its own login
  - label: team                   # letters and digits: VITRINE_JIRA_TEAM_* in secrets.env
    url: https://team.atlassian.net
    email: ""
    token: ""
vault_vitrine_gitlab_hosts: []    # more GitLab hosts: [{label, url, token}]
```

The board token (`VITRINE_BOARD_TOKEN`) is for a board that is reached through a proxy or listens beyond loopback: a request that carries it may open terminals, the store and the settings (the README's "From the browser"). Leave it empty for a board on `127.0.0.1` alone.

The single-site variables keep working as they are; a site only needs a list entry when it is not the one of `vault_vitrine_jira_url`.

The vault password is the first of: `$VITRINE_VAULT_PASSWORD`, the macOS Keychain item `vitrine-ansible-vault`, the file `~/.config/vitrine/vault-password` (mode 0600). Keep a copy in your password manager: without it the vault cannot be opened, and its secrets have to be entered again.

Commands, run in `ansible/`:

| Task | Command |
|---|---|
| Read | `ansible-vault view group_vars/all/vault.yml` |
| Change | `ansible-vault edit group_vars/all/vault.yml`, then `./deploy` |
| Password into the Keychain | `security add-generic-password -U -a "$USER" -s vitrine-ansible-vault -w "$(cat ~/.config/vitrine/vault-password)"` |
| Password on another machine | Put it in `~/.config/vitrine/vault-password` there (`chmod 600`), or export `VITRINE_VAULT_PASSWORD` |
| New password | `(umask 077; openssl rand -base64 48 \| tr -d '\n' > ~/.config/vitrine/vault-password.new)`, `ansible-vault rekey --new-vault-password-file ~/.config/vitrine/vault-password.new group_vars/all/vault.yml`, `mv ~/.config/vitrine/vault-password.new ~/.config/vitrine/vault-password`, then the Keychain command again |

Never commit a decrypted copy: `.gitignore` keeps out `*.decrypted.yml` and `*.plain.yml`, and CI fails when `vault.yml` is not encrypted.

## A server beside your own computer

Your own computer has the install you made with `./install.sh`; the server is a Linux machine without a screen that you reach over SSH and Tailscale. A small folder of your own next to your Vitrine checkout describes it. It needs no vault: every secret is empty by default, and the logins for GitHub, GitLab and Jira can be added on the server's page.

`ansible.cfg`:

```ini
[defaults]
inventory = inventory.yml
roles_path = ../vitrine/ansible/roles
```

`inventory.yml`:

```yaml
all:
  hosts:
    server:
      ansible_host: server.example
      ansible_user: me
      vitrine_kind: server
      vitrine_version: 7cc3c97 # the commit of ../vitrine, so the role and the server's Vitrine match
      vitrine_tailscale_serve: false # Remote access, turned on in the page, serves port 443
      vitrine_backup_nightly: true
      vitrine_backup_keep: 7
      # Once Remote access is on: the address it shows, for the links agents print.
      # vitrine_url: https://server.example.ts.net
```

`server.yml`:

```yaml
- name: Vitrine on the server
  hosts: server
  gather_facts: true
  gather_subset: [min]
  roles:
    - vitrine
```

`ansible-playbook server.yml` installs and updates it, and `ansible-playbook --check --diff server.yml` shows what would change.

### The first time, from a shell

The server needs no browser and nobody logged in at it. In this order:

1. **Tailscale on the server:** installed and signed in as you, not as a tagged machine, with MagicDNS and HTTPS certificates on in its admin console. Then once `sudo tailscale set --operator="$USER"` there, so that Vitrine, which runs as you, may serve its page.
2. **What needs root**, from the folder above: `ansible-playbook -K ../vitrine/ansible/system.yml -e vitrine_chromium_deps=false` installs ffmpeg and turns lingering on, so your services run with nobody logged in. Chromium is only for screenshots and recordings made on the server: leave the `-e` out where Node is installed and you want them, and run `vitrine setup-browser` there afterwards.
3. **Claude Code on the server:** install it, then sign in over SSH: `ssh -t me@server.example`, then `claude`. It prints an address; open it in your own computer's browser, sign in, and paste the code it shows back into the terminal. Never copy a login over from another computer. Without a sign-in there, `claude setup-token` on your own computer makes a long-lived token: export it as `CLAUDE_CODE_OAUTH_TOKEN` in a file your login shell on the server reads and only you may read. The sessions get it that way; the helper and the master, which the web server runs itself, do not, so signing in is the better way.
4. **Vitrine:** `ansible-playbook server.yml`. A second run reports `changed=0`.
5. **Its page, once, through SSH:** on your own computer run `ssh -N -L 4848:127.0.0.1:4747 me@server.example` and open `http://localhost:4848`. (4848, because 4747 is your own computer's Vitrine.) What comes through your own SSH counts as the server's own, so this page may change everything, which a page reached over the tailnet may not.
6. **Remote access, in that page:** Settings, Remote access, turn it on. It shows the server's address, `https://server.example.ts.net`. Press Pair a device, open the address in your own computer's browser and type the code there; the same for a phone. The forward can then be closed. It is needed again for what only the server itself may do, such as pairing another device.
7. **The links agents print:** put that address in `vitrine_url` and run step 4 again. Without it they say `http://localhost:4747`, which on your own computer is its own Vitrine.
8. **Check:** `ssh me@server.example '~/.local/bin/vitrine doctor'` says "a server" on the line `computer` and "on" on the line `lingering`. After `sudo reboot`, the address answers again before anyone logs in.

To have both computers' sessions on one page, see the page on linked computers.

### The nightly backup

`systemctl --user list-timers vitrine-backup.timer` says when it runs next, `systemctl --user start vitrine-backup.service` makes one now, and `journalctl --user -u vitrine-backup.service` says how the last ones went. Nothing in Vitrine tells of one that failed, so look now and then, and copy the folder to another machine: it is on the same disk as the store. Putting one back: [docs/releasing.md](../docs/releasing.md#rolling-back).

## From another playbook

The role takes everything as variables, so a playbook that manages several users on one machine can include it once per user, each with its own checkout, data folder, port and HTTPS port. Add this repo's `ansible/roles` to that playbook's `roles_path`, and keep the secrets in that repo's own vault.

```yaml
- name: Vitrine for each user
  ansible.builtin.include_role:
    name: vitrine
    apply: { become: true, become_user: "{{ inst.user }}" }
  vars:
    vitrine_user_home: "/home/{{ inst.user }}"
    vitrine_version: 7cc3c97 # a pinned commit or tag
    vitrine_port: "{{ inst.vitrine_port }}"
    vitrine_tailscale_serve: true
    vitrine_tailscale_https_port: "{{ inst.vitrine_https_port }}"
    vitrine_github_token: "{{ inst.vitrine_github_token | default('') }}"
  loop: "{{ instances }}"
  loop_control: { loop_var: inst, label: "{{ inst.user }}" }
```

System packages stay with the playbook that runs as root (or `system.yml`). So does lingering: with `become_user`, a user who is not logged in has no service manager until it is on, and `install.sh` then writes no services. Turn it on for each user (`loginctl enable-linger`, or `vitrine_linger_users` of `system.yml`) before the role runs.
