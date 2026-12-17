"""创建 GitHub Release 并上传桌面版产物。

用法：python scripts/release.py [额外文件路径 ...]
默认上传 index.html 与 dist/ 下的 exe。
"""
import glob
import json
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

OWNER = 'gangan-hub'
REPO = 'image-studio'
TAG = 'v1.0.0'
NAME = 'v1.0.0 初始版本'
BODY = """## 图片工坊 Image Studio — 初始发布

完全离线、免安装的本地图片处理工具。

### 下载
- **ImageStudio-Portable-1.0.0.exe** — Windows 桌面便携版，解压双击即用，无需安装
- **index.html** — 单文件版，双击用浏览器打开即可，任何系统可用

### 功能
尺寸缩放、按 KB/MB 定向压缩、旋转矫正、裁剪（含证件照尺寸）、调色滤镜、本地抠图换背景、格式转换、撤销重做。

### 隐私
所有图片处理均在本地完成，不上传任何数据，无网络请求。

"""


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


def req(url, method='GET', data=None, raw=False, content_type='application/json'):
    if raw:
        body = data
    else:
        body = json.dumps(data).encode('utf-8') if data is not None else None
    r = urllib.request.Request(url, data=body, method=method, headers={
        'Authorization': f'Bearer {TOKEN}',
        'Accept': 'application/vnd.github+json',
        'Content-Type': content_type,
        'User-Agent': 'image-studio-publisher',
    })
    with urllib.request.urlopen(r, timeout=300) as resp:
        return json.load(resp)


def main():
    # 若已存在同 tag 的 release 则复用
    try:
        rel = req(f'{API}/releases/tags/{TAG}')
        print(f'复用已有 Release: {rel["html_url"]}')
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        rel = req(f'{API}/releases', 'POST', {
            'tag_name': TAG, 'name': NAME, 'body': BODY,
            'draft': False, 'prerelease': False,
        })
        print(f'已创建 Release: {rel["html_url"]}')

    files = ['index.html']
    exes = glob.glob('dist/*.exe')
    files += sorted(exes)
    files += [p for p in sys.argv[1:] if p not in files]

    existing = {a['name'] for a in req(f'{rel["url"]}/assets')}
    for path in files:
        if not os.path.isfile(path):
            print(f'  跳过（不存在）: {path}')
            continue
        name = os.path.basename(path)
        if name in existing:
            print(f'  已存在，跳过: {name}')
            continue
        with open(path, 'rb') as f:
            data = f.read()
        upload_url = f'https://uploads.github.com/repos/{OWNER}/{REPO}/releases/{rel["id"]}/assets?name={urllib.parse.quote(name)}'
        req(upload_url, 'POST', data, raw=True, content_type='application/octet-stream')
        print(f'  已上传: {name} ({len(data) / 1048576:.2f} MB)')

    print('Release 地址:', rel['html_url'])


if __name__ == '__main__':
    main()
