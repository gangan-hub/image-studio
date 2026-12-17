"""用 Git 凭据中的 token 通过 GitHub API 一次性提交所有工程文件。

用法：python scripts/push_github.py [--message "提交说明"]
"""
import argparse
import base64
import json
import os
import subprocess
import sys
import urllib.request

OWNER = 'gangan-hub'
REPO = 'image-studio'
BRANCH = 'main'
FILES = [
    'README.md', 'LICENSE', '.gitignore', 'build.js', 'package.json',
    'electron/main.js', 'src/template.html', 'src/style.css', 'src/app.js',
    'index.html', 'scripts/push_github.py', 'scripts/release.py',
    'scripts/check.js', 'scripts/smoke_test.js',
]


def get_token():
    p = subprocess.run(
        ['git', 'credential', 'fill'],
        input='protocol=https\nhost=github.com\n\n',
        capture_output=True, text=True, check=True,
    )
    for line in p.stdout.splitlines():
        if line.startswith('password='):
            return line.split('=', 1)[1]
    raise SystemExit('错误：未找到 GitHub 访问令牌')


TOKEN = get_token()
os.chdir(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
API = f'https://api.github.com/repos/{OWNER}/{REPO}'
HEADERS = {
    'Authorization': f'Bearer {TOKEN}',
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'image-studio-publisher',
}


def req(url, method='GET', data=None):
    body = json.dumps(data).encode('utf-8') if data is not None else None
    request = urllib.request.Request(url, data=body, method=method, headers=HEADERS)
    with urllib.request.urlopen(request, timeout=60) as resp:
        return json.load(resp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--message', default='feat: 图片工坊 — 离线图片处理工具')
    args = ap.parse_args()

    ref = req(f'{API}/git/ref/heads/{BRANCH}')
    base_sha = ref['object']['sha']
    base_tree = req(f'{API}/git/commits/{base_sha}')['tree']['sha']

    entries = []
    for path in FILES:
        with open(path, 'rb') as f:
            content = f.read()
        blob = req(f'{API}/git/blobs', 'POST', {
            'content': base64.b64encode(content).decode('ascii'),
            'encoding': 'base64',
        })
        entries.append({'path': path, 'mode': '100644', 'type': 'blob', 'sha': blob['sha']})
        print(f'  staged {path} ({len(content)} B)')

    tree = req(f'{API}/git/trees', 'POST', {'base_tree': base_tree, 'tree': entries})
    commit = req(f'{API}/git/commits', 'POST', {
        'message': args.message,
        'tree': tree['sha'],
        'parents': [base_sha],
    })
    req(f'{API}/git/refs/heads/{BRANCH}', 'PATCH', {'sha': commit['sha'], 'force': False})
    print(f'已推送提交 {commit["sha"][:10]} 到 {OWNER}/{REPO}:{BRANCH}')


if __name__ == '__main__':
    main()
