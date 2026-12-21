#!/usr/bin/env python3
"""Drafting server: serves index.html and a small JSON API that stores projects.

Run from the directory that should hold the projects:

    cd ~/flyers && python3 /path/to/drafting/server.py [port]

Each project is a sub-directory of the working directory containing project.json,
images/ and CLAUDE.md. Listens on 127.0.0.1 only. Standard library only.
"""
import hashlib
import itertools
import json
import os
import re
import secrets
import sys
import threading
import traceback
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = Path.cwd().resolve()  # projects live directly inside this directory
HOST = '127.0.0.1'
DEFAULT_PORT = 8765
PROJECT_FILE = 'project.json'
MAX_JSON = 20 * 1024 * 1024
MAX_IMAGE = 50 * 1024 * 1024
IMAGE_NAME = re.compile(r'[A-Za-z0-9_-]{1,80}\.(png|jpe?g|gif|webp|bmp|avif)', re.IGNORECASE)
JSON_TYPE = 'application/json; charset=utf-8'
# Serialises the If-Match check and the write of project.json, so two saves cannot both pass the check.
WRITE_LOCK = threading.Lock()
IMAGE_TYPES = {
    'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg', 'gif': 'image/gif',
    'webp': 'image/webp', 'bmp': 'image/bmp', 'avif': 'image/avif',
}


class HttpError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def new_id():
    return secrets.token_hex(4)


def slugify(title):
    s = unicodedata.normalize('NFKD', title).encode('ascii', 'ignore').decode()
    s = re.sub(r'[^a-z0-9]+', '-', s.lower()).strip('-')[:60].strip('-')
    return s or 'project'


def project_dir(name):
    """Resolve a project directory name, rejecting anything that is not a direct child of ROOT."""
    if not name or name in ('.', '..') or name.startswith('.') or '/' in name or '\\' in name:
        raise HttpError(400, 'invalid project name')
    path = (ROOT / name).resolve()
    if path.parent != ROOT:
        raise HttpError(400, 'invalid project name')
    return path


def existing_project(name):
    path = project_dir(name)
    if not (path / PROJECT_FILE).is_file():
        raise HttpError(404, 'no such project')
    return path


def image_path(project, name):
    if not IMAGE_NAME.fullmatch(name):
        raise HttpError(400, 'invalid image name')
    images = project / 'images'
    path = images / name
    if path.resolve().parent != images.resolve():
        raise HttpError(400, 'invalid image name')
    return path


def write_atomic(path, data):
    """Write to a temp file in the same folder, then rename over the target (readers see old or new, never half)."""
    tmp = path.with_name(f'.{path.name}.{secrets.token_hex(4)}.tmp')
    try:
        tmp.write_bytes(data)
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def version_of(data):
    """Version token of a project.json: a hash of its bytes, so any external rewrite changes it."""
    return hashlib.sha256(data).hexdigest()[:32]


def list_projects():
    out = []
    for p in sorted(ROOT.iterdir()):
        if p.name.startswith('.') or p.is_symlink() or not p.is_dir():
            continue
        if not (p / PROJECT_FILE).is_file():
            continue
        title = p.name
        try:
            t = json.loads((p / PROJECT_FILE).read_text(encoding='utf-8')).get('title')
            if isinstance(t, str) and t.strip():
                title = t
        except (OSError, ValueError, AttributeError):
            pass
        out.append({'dir': p.name, 'title': title})
    return out


def create_project(title):
    base = slugify(title)
    for n in itertools.count(1):
        name = base if n == 1 else f'{base}-{n}'
        path = ROOT / name
        try:
            path.mkdir()
            break
        except FileExistsError:
            continue
    (path / 'images').mkdir()
    write_atomic(path / 'CLAUDE.md', (HERE / 'CLAUDE.template.md').read_bytes())
    project = {'title': title, 'version': 1,
               'pages': [{'id': new_id(), 'title': 'Page 1', 'items': []}]}
    write_atomic(path / PROJECT_FILE, json.dumps(project, indent=2, ensure_ascii=False).encode('utf-8'))
    return {'dir': name, 'title': title}


class Handler(BaseHTTPRequestHandler):
    server_version = 'drafting'

    def do_GET(self):
        self.route('GET')

    def do_PUT(self):
        self.route('PUT')

    def do_POST(self):
        self.route('POST')

    def route(self, method):
        try:
            self.check_host()
            path = urlsplit(self.path).path
            if method == 'GET' and path in ('/', '/index.html'):
                return self.send_bytes((HERE / 'index.html').read_bytes(), 'text/html; charset=utf-8')
            # Split before decoding so an encoded slash cannot create extra segments.
            segs = [unquote(s) for s in path.split('/')]
            if segs[:2] != ['', 'api']:
                raise HttpError(404, 'not found')
            rest = segs[2:]
            if rest == ['base'] and method == 'GET':
                return self.send_json({'path': str(ROOT)})
            if rest == ['projects'] and method == 'GET':
                return self.send_json(list_projects())
            if rest == ['projects'] and method == 'POST':
                data = self.read_json()
                title = data.get('title')
                if not isinstance(title, str) or not title.strip():
                    raise HttpError(400, 'title is required')
                return self.send_json(create_project(title.strip()[:200]), 201)
            if len(rest) == 2 and rest[0] == 'project' and method == 'GET':
                body = (existing_project(rest[1]) / PROJECT_FILE).read_bytes()
                return self.send_bytes(body, JSON_TYPE, headers=[('ETag', f'"{version_of(body)}"')])
            if len(rest) == 3 and rest[0] == 'project' and rest[2] == 'version' and method == 'GET':
                body = (existing_project(rest[1]) / PROJECT_FILE).read_bytes()
                return self.send_json({'version': version_of(body)})
            if len(rest) == 2 and rest[0] == 'project' and method == 'PUT':
                project = existing_project(rest[1])
                data = self.read_json()
                if not isinstance(data.get('pages'), list):
                    raise HttpError(400, 'project.json needs a pages array')
                text = json.dumps(data, indent=2, ensure_ascii=False).encode('utf-8')
                expected = self.headers.get('If-Match')  # optional; when sent, it must name the current version
                with WRITE_LOCK:
                    current = version_of((project / PROJECT_FILE).read_bytes())
                    if expected is not None and expected.strip().strip('"') != current:
                        return self.send_json({'error': 'version conflict', 'version': current}, 409)
                    write_atomic(project / PROJECT_FILE, text)
                return self.send_json({'ok': True, 'version': version_of(text)})
            if len(rest) == 4 and rest[0] == 'project' and rest[2] == 'images':
                project = existing_project(rest[1])
                if method == 'GET':
                    path = image_path(project, rest[3])
                    if not path.is_file():
                        raise HttpError(404, 'no such image')
                    ext = rest[3].rsplit('.', 1)[-1].lower()
                    return self.send_bytes(path.read_bytes(), IMAGE_TYPES[ext])
                if method == 'PUT':
                    path = image_path(project, rest[3])
                    body = self.read_body(MAX_IMAGE)
                    (project / 'images').mkdir(exist_ok=True)
                    write_atomic(path, body)
                    return self.send_json({'src': f'images/{rest[3]}'})
            raise HttpError(404, 'not found')
        except HttpError as e:
            self.send_json({'error': str(e)}, e.status)
        except Exception:
            traceback.print_exc()
            self.send_json({'error': 'internal error'}, 500)

    def log_message(self, *args):
        pass  # the browser polls twice a second; request logging would flood the terminal

    def check_host(self):
        # Guards against DNS rebinding: only requests addressed to the local server are served.
        port = self.server.server_address[1]
        if self.headers.get('Host') not in (f'{HOST}:{port}', f'localhost:{port}'):
            raise HttpError(403, 'bad host')

    def read_body(self, limit):
        length = self.headers.get('Content-Length')
        if length is None:
            raise HttpError(411, 'Content-Length required')
        try:
            n = int(length)
        except ValueError:
            raise HttpError(400, 'bad Content-Length')
        if n < 0 or n > limit:
            raise HttpError(413, 'body too large')
        return self.rfile.read(n)

    def read_json(self):
        ctype = self.headers.get('Content-Type', '').split(';')[0].strip().lower()
        if ctype != 'application/json':
            raise HttpError(415, 'expected application/json')
        try:
            data = json.loads(self.read_body(MAX_JSON))
        except ValueError:
            raise HttpError(400, 'invalid JSON')
        if not isinstance(data, dict):
            raise HttpError(400, 'expected a JSON object')
        return data

    def send_json(self, obj, status=200):
        self.send_bytes(json.dumps(obj).encode('utf-8'), JSON_TYPE, status)

    def send_bytes(self, body, ctype, status=200, headers=()):
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)


def main():
    port = DEFAULT_PORT
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            sys.exit('usage: server.py [port]')
    try:
        httpd = ThreadingHTTPServer((HOST, port), Handler)
    except OSError as e:
        sys.exit(f'cannot listen on {HOST}:{port}: {e}')
    print(f'Projects folder: {ROOT}')
    print(f'Open http://{HOST}:{port}/ in your browser (Ctrl+C to stop)', flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == '__main__':
    main()
