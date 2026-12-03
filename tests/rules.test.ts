// The PostToolUse detection rules: which tool calls look like a change outside
// version control, and which are left alone. Positives and negatives side by
// side; a missed reminder is better than noise.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  inRepository,
  notices,
  type RuleContext,
  ruleContext,
  untrackedPath,
} from '../src/hooks/rules.ts';
import { parseShell, unwrap } from '../src/hooks/shell.ts';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'vitrine-rules-')));
const HOME = join(ROOT, 'home');
const REPO = join(ROOT, 'repo');
const ANSIBLE = join(ROOT, 'ansible');
const PLAIN = join(ROOT, 'plain');
const SCRATCH = join(ROOT, 'scratch');
const DATA = join(ROOT, 'vitrine-data');
for (const dir of [
  join(HOME, '.claude', 'projects', '-x', 'memory'),
  join(REPO, '.git'),
  join(REPO, 'src'),
  join(ANSIBLE, 'roles', 'web', 'tasks'),
  PLAIN,
  SCRATCH,
  DATA,
]) {
  mkdirSync(dir, { recursive: true });
}
writeFileSync(join(ANSIBLE, 'ansible.cfg'), '[defaults]\n');

afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

// The fixtures live in the temp folder, so the test context names its own scratch.
const ctx: RuleContext = {
  cwd: REPO,
  home: HOME,
  claudeDir: join(HOME, '.claude'),
  vitrineHome: DATA,
  scratch: [SCRATCH],
  tracked: inRepository,
};

const bash = (command: string) => ({
  tool_name: 'Bash',
  tool_input: { command },
  tool_response: {},
});
const edit = (file_path: string, tool_name = 'Edit') => ({
  tool_name,
  tool_input: { file_path },
  tool_response: { filePath: file_path },
});
const mcp = (tool_name: string) => ({ tool_name, tool_input: {}, tool_response: {} });
const targets = (call: Parameters<typeof notices>[0]) => notices(call, ctx).map((n) => n.target);

describe('caught', () => {
  test.each([
    ['a system setting edited', edit('/etc/nginx/nginx.conf'), ['file:/etc/nginx/nginx.conf']],
    ['a service file under /opt', edit('/opt/shop/config.yml'), ['file:/opt/shop/config.yml']],
    [
      'a dotfile written in the home folder',
      edit(join(HOME, '.zshrc'), 'Write'),
      [`file:${HOME}/.zshrc`],
    ],
    [
      'an app setting in the home folder',
      edit(join(HOME, 'Library', 'Application Support', 'Code', 'User', 'settings.json')),
      [`file:${HOME}/Library/Application Support/Code/User/settings.json`],
    ],
    [
      'a launch agent copied in',
      bash('cp shop.plist ~/Library/LaunchAgents/com.example.shop.plist'),
      [`file:${HOME}/Library/LaunchAgents/com.example.shop.plist`],
    ],
    ['a copy to a mounted volume', bash('cp backup.zip /Volumes/USB/'), ['file:/Volumes/USB']],
    [
      'a file moved into a synced folder',
      bash(`mv report.pdf ${HOME}/Dropbox/reports/`),
      [`file:${HOME}/Dropbox/reports`],
    ],
    ['a folder made under /etc', bash('mkdir -p /etc/nginx/conf.d'), ['file:/etc/nginx/conf.d']],
    [
      'a service restarted over ssh',
      bash("ssh web-1 'sudo systemctl restart php8.3-fpm'"),
      ['ssh:web-1'],
    ],
    [
      'a deploy and migration over ssh',
      bash(
        'ssh -i key.pem deploy@10.0.0.5 "cd /srv/app && git pull && php artisan migrate --force"',
      ),
      ['ssh:10.0.0.5'],
    ],
    [
      'a file appended over ssh',
      bash(`ssh web-1 "echo 'x' | sudo tee -a /etc/hosts"`),
      ['ssh:web-1'],
    ],
    ['a nested shell over ssh', bash(`bash -c "ssh web-1 'sudo reboot'"`), ['ssh:web-1']],
    [
      'ssh after cd and an assignment',
      bash('cd /srv && FOO=1 ssh web-1 rm -rf /srv/old'),
      ['ssh:web-1'],
    ],
    ['an upload with scp', bash('scp build.tar.gz web-1:/srv/releases/'), ['scp:web-1']],
    ['an upload with rsync', bash('rsync -avz dist/ deploy@web-1:/var/www/app/'), ['rsync:web-1']],
    [
      'an S3 upload with a profile',
      bash('aws --profile prod s3 cp report.csv s3://shop-exports/2026/ --acl private'),
      ['aws:prod:s3://shop-exports'],
    ],
    [
      'an S3 delete',
      bash('aws s3 rm s3://shop-exports/old --recursive'),
      ['aws::s3://shop-exports'],
    ],
    ['an EC2 write verb', bash('aws ec2 terminate-instances --instance-ids i-123'), ['aws::ec2']],
    ['a Cloud Run deploy', bash('gcloud run deploy shop --image eu.gcr.io/x/shop'), ['gcloud:run']],
    [
      'a rollout restart',
      bash('kubectl --context prod rollout restart deploy/api'),
      ['kubectl:prod'],
    ],
    ['a kubectl apply', bash('kubectl apply -f k8s/'), ['kubectl:current context']],
    [
      'a write inside a pod',
      bash('kubectl exec -it api-0 -- sh -c "rm /data/cache.db"'),
      ['kubectl:current context'],
    ],
    ['a helm upgrade', bash('helm upgrade shop ./chart -f values.yaml'), ['helm:shop']],
    [
      'an ansible ad-hoc module',
      bash('ansible web -m service -a "name=nginx state=restarted" -b'),
      ['ansible:web'],
    ],
    ['an ansible ad-hoc shell write', bash('ansible all -a "rm -rf /srv/cache"'), ['ansible:all']],
    [
      'an UPDATE on a remote database',
      bash(
        'psql -h db.prod.example.com -U app -c "UPDATE coupons SET active = false WHERE id = 4"',
      ),
      ['db:db.prod.example.com'],
    ],
    [
      'a DELETE through a connection URL',
      bash('psql "postgresql://app@db.prod.example.com/shop" -c "DELETE FROM carts WHERE id = 1"'),
      ['db:db.prod.example.com/shop'],
    ],
    [
      'SQL from a here-document',
      bash(
        "mysql -h mysql.prod.example.com shop <<'SQL'\nUPDATE orders SET state = 'x' WHERE id = 1;\nSQL",
      ),
      ['db:mysql.prod.example.com'],
    ],
    [
      'a redis delete',
      bash('redis-cli -h cache.prod.example.com DEL session:42'),
      ['db:cache.prod.example.com'],
    ],
    [
      'a GitHub API patch',
      bash('gh api -X PATCH repos/org/shop/issues/12 -f state=closed'),
      ['gh-api:PATCH repos/org/shop/issues/N'],
    ],
    [
      'GitHub API fields mean POST',
      bash('gh api repos/org/shop/issues/12/comments -f body=hi'),
      ['gh-api:POST repos/org/shop/issues/N/comments'],
    ],
    ['a GitHub secret', bash('gh secret set STRIPE_KEY --body x'), ['gh:secret set']],
    [
      'a POST to a remote API',
      bash('curl -X POST https://api.stripe.com/v1/refunds -d charge=ch_1'),
      ['http:POST api.stripe.com'],
    ],
    [
      'curl --json means POST',
      bash(`curl -sS --json '{"a":1}' https://hooks.example.com/deploy`),
      ['http:POST hooks.example.com'],
    ],
    [
      'a system file through sudo tee',
      bash('echo "127.0.0.1 shop.test" | sudo tee -a /etc/hosts'),
      ['file:/etc/hosts'],
    ],
    [
      'a here-document appended to a dotfile',
      bash("cat >> ~/.ssh/config <<'EOF'\nHost web-1\n  User deploy\nEOF"),
      [`file:${HOME}/.ssh/config`],
    ],
    ['a copy into /etc', bash('cp app.env /etc/app/app.env'), ['file:/etc/app/app.env']],
    [
      'sed -i on a dotfile',
      bash("sed -i 's/a/b/' ~/.config/app.ini"),
      [`file:${HOME}/.config/app.ini`],
    ],
    ['a service restarted with sudo', bash('sudo systemctl restart nginx'), ['sudo:systemctl']],
    ['a Homebrew install', bash('brew install jq'), ['brew:install']],
    [
      'a macOS default',
      bash('defaults write com.apple.dock autohide -bool true'),
      ['defaults:write'],
    ],
    ['a crontab replaced', bash('crontab cron.txt'), ['crontab']],
    ['a global npm install', bash('npm install -g pnpm'), ['npm:global']],
    [
      'a global git setting',
      bash('git config --global user.email me@example.com'),
      ['git-config:--global'],
    ],
    ['a Cloudflare secret', bash('wrangler secret put API_KEY'), ['wrangler:secret put']],
    ['a Fly secret', bash('fly secrets set KEY=x -a shop'), ['fly:secrets set']],
    ['a Heroku setting', bash('heroku config:set KEY=x -a shop'), ['heroku:config:set']],
    ['a tailnet service', bash('tailscale serve --bg 4747'), ['tailscale:serve --bg']],
    [
      'a Jira transition',
      mcp('mcp__plugin_atlassian_atlassian__transitionJiraIssue'),
      ['mcp:plugin_atlassian_atlassian/transitionJiraIssue'],
    ],
    [
      'an email sent',
      mcp('mcp__claude_ai_Gmail__send_message'),
      ['mcp:claude_ai_Gmail/send_message'],
    ],
    [
      'a Jira comment',
      mcp('mcp__plugin_atlassian_atlassian__addOrEditJiraIssueComment'),
      ['mcp:plugin_atlassian_atlassian/addOrEditJiraIssueComment'],
    ],
  ])('%s', (_name, call, expected) => {
    expect(targets(call)).toEqual(expected);
  });

  test('a notice says where and what, for the reminder', () => {
    expect(notices(bash("ssh web-1 'sudo systemctl restart nginx'"), ctx)).toEqual([
      { target: 'ssh:web-1', where: 'web-1', what: 'ssh web-1: systemctl restart' },
    ]);
  });
});

describe('left alone', () => {
  test.each([
    ['an edit in an ordinary folder outside any repository', edit(join(PLAIN, 'app.conf'))],
    [
      'a notebook in an ordinary folder',
      { tool_name: 'NotebookEdit', tool_input: { notebook_path: join(PLAIN, 'n.ipynb') } },
    ],
    ['a copy into a backup folder', bash(`cp report.pdf ${PLAIN}/backup/`)],
    ['a copy into a work folder in the home folder', bash('cp -r dist ~/Work/shop-build')],
    ['a move between ordinary folders', bash(`mv ${PLAIN}/a.txt ${PLAIN}/old/a.txt`)],
    ['a new folder in a work folder', bash(`mkdir -p ${PLAIN}/new/folder`)],
    ['a new folder in the home folder', bash('mkdir ~/Backups')],
    ['a file touched in Documents', bash('touch ~/Documents/notes.txt')],
    ['a write to an app log', edit(join(HOME, 'Library', 'Logs', 'shop', 'x.log'), 'Write')],
    ['an edit in a git repository', edit(join(REPO, 'src', 'app.ts'))],
    [
      'a new file in new folders of a git repository',
      edit(join(REPO, 'deep', 'new', 'file.ts'), 'Write'),
    ],
    [
      'an edit in an Ansible repository outside git',
      edit(join(ANSIBLE, 'roles', 'web', 'tasks', 'main.yml')),
    ],
    ['a scratch file', edit(join(SCRATCH, 'qa.mjs'), 'Write')],
    [
      "Claude Code's own memory",
      edit(join(HOME, '.claude', 'projects', '-x', 'memory', 'notes.md')),
    ],
    ["Vitrine's own data", edit(join(DATA, 'config.json'))],
    [
      'a failed edit',
      {
        tool_name: 'Edit',
        tool_input: { file_path: join(PLAIN, 'x') },
        tool_response: 'Error: no match',
      },
    ],
    ['a read', { tool_name: 'Read', tool_input: { file_path: join(PLAIN, 'x') } }],
    ['a status over ssh', bash("ssh web-1 'systemctl status nginx'")],
    ['a log read over ssh', bash("ssh web-1 'tail -n 50 /var/log/nginx/error.log | grep 500'")],
    ['ssh with no command', bash('ssh web-1')],
    ['a download with scp', bash('scp web-1:/var/log/app.log ./')],
    ['an rsync dry run', bash('rsync -avzn dist/ web-1:/var/www/')],
    ['an S3 listing', bash('aws s3 ls s3://shop-exports')],
    ['an S3 download', bash('aws s3 cp s3://shop-exports/report.csv ./report.csv')],
    ['an AWS read', bash('aws --profile prod ec2 describe-instances')],
    ['who am I on AWS', bash('aws sts get-caller-identity')],
    ['a kubectl read', bash('kubectl get pods -n shop')],
    ['a kubectl dry run', bash('kubectl apply --dry-run=client -f k8s/')],
    ['a local gcloud setting', bash('gcloud config set project shop')],
    ['an ansible playbook (tracked)', bash('ansible-playbook site.yml -l web')],
    ['an ansible check', bash('ansible web -m service -a "name=nginx state=restarted" --check')],
    ['SQL on the local socket', bash('psql -c "UPDATE coupons SET active = false"')],
    ['SQL on localhost', bash('psql -h localhost -c "DELETE FROM carts"')],
    ['SQL on a compose service', bash('psql -h db -c "DELETE FROM carts"')],
    ['a remote SELECT', bash('psql -h db.prod.example.com -c "SELECT * FROM coupons"')],
    ['a POST to the dev server', bash('curl -X POST http://localhost:3000/api/cart -d x=1')],
    ['a POST to a compose service', bash('curl -X POST http://api:3000/x')],
    ['a plain GET', bash('curl -sS https://example.com/status')],
    ['a GitHub API read', bash('gh api repos/org/shop/pulls')],
    ['a GraphQL query', bash(`gh api graphql -f query='{ viewer { login } }'`)],
    ['a pull request (read from the transcript)', bash('gh pr create --title x --body y')],
    ['output to /dev/null', bash('echo hi > /dev/null 2>&1')],
    ['a relative redirect', bash('ls > out.txt')],
    ['a scratch redirect', bash(`echo x > ${SCRATCH}/x.txt`)],
    ['a commit message that mentions ssh', bash('git commit -m "ssh web-1 rm -rf /srv"')],
    ['a relative copy', bash('cp a.txt b.txt')],
    ['a delete in a repository', bash(`rm -rf ${REPO}/node_modules`)],
    [
      'a here-document into scratch',
      bash(`cat <<'EOF' > ${SCRATCH}/q.sql\nUPDATE x SET y = 1;\nEOF`),
    ],
    ['brew list', bash('brew list')],
    ['defaults read', bash('defaults read com.apple.dock')],
    ['crontab -l', bash('crontab -l')],
    ['systemctl status', bash('systemctl status nginx')],
    ['git config read', bash('git config --global user.name')],
    ['a local npm install', bash('npm install')],
    ['local docker compose', bash('docker compose up -d')],
    ['a browser click', mcp('mcp__plugin_chrome-devtools-mcp_chrome-devtools__click')],
    ['a mail search', mcp('mcp__claude_ai_Gmail__search_threads')],
    ['a Jira read', mcp('mcp__plugin_atlassian_atlassian__getJiraIssue')],
    ['an Atlassian read', mcp('mcp__plugin_atlassian_atlassian__executeRead')],
  ])('%s', (_name, call) => {
    expect(targets(call)).toEqual([]);
  });

  test("another user's files matter; the owner's work folders do not", () => {
    const owner: RuleContext = { ...ctx, home: '/Users/owner', tracked: () => false };
    expect(untrackedPath('/Users/someone/notes.txt', owner)).toBe('/Users/someone/notes.txt');
    expect(untrackedPath('/Users/Shared/x.txt', owner)).toBe('/Users/Shared/x.txt');
    expect(untrackedPath('/Users/owner/Work/x.txt', owner)).toBeNull();
    expect(untrackedPath('/Users/owner/.ssh/config', owner)).toBe('/Users/owner/.ssh/config');
    expect(untrackedPath('/Users/owner/Library/CloudStorage/Box/x', owner)).toBe(
      '/Users/owner/Library/CloudStorage/Box/x',
    );
    expect(untrackedPath('/var/tmp/x', owner)).toBeNull();
  });

  test('temp folders and the scratchpad are scratch on this machine', () => {
    const real = ruleContext(REPO, join(HOME, '.claude'), DATA, join(ROOT, 'pad'));
    expect(untrackedPath('/tmp/x.txt', real)).toBeNull();
    expect(untrackedPath(join(tmpdir(), 'x.txt'), real)).toBeNull();
    expect(untrackedPath(join(ROOT, 'pad', 'x.txt'), real)).toBeNull();
  });
});

describe('the shell reader', () => {
  test('splits commands and keeps quoted words whole', () => {
    expect(parseShell(`a 'b c' "d \\"e\\"" && f | g; h || i\nj`).map((s) => s.argv)).toEqual([
      ['a', 'b c', 'd "e"'],
      ['f'],
      ['g'],
      ['h'],
      ['i'],
      ['j'],
    ]);
  });

  test('collects redirection targets, not descriptors, and skips here-documents', () => {
    expect(parseShell('cmd >out.log 2>&1 2>>err.log <in.txt')).toEqual([
      { argv: ['cmd'], writes: ['out.log', 'err.log'] },
    ]);
    expect(parseShell("cat <<'EOF' > f\nssh web-1 rm x\nEOF\necho done")).toEqual([
      { argv: ['cat'], writes: ['f'] },
      { argv: ['echo', 'done'], writes: [] },
    ]);
  });

  test('unwraps assignments and wrappers, and says when sudo runs it', () => {
    expect(unwrap(['FOO=1', 'sudo', '-u', 'www', 'env', 'A=b', 'nohup', 'rm', 'x'])).toEqual({
      argv: ['rm', 'x'],
      sudo: true,
    });
    expect(unwrap(['timeout', '30', 'ssh', 'web-1'])).toEqual({
      argv: ['ssh', 'web-1'],
      sudo: false,
    });
  });
});
