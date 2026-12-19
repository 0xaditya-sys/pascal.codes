/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** Fixed POSIX helper. Only JSON travels on stdin. Never interpolate paths or file text into shell commands. */
export const remoteHelper = String.raw`
import os, sys, json, stat, hashlib, tempfile, base64
def fail(message):
    sys.exit(message)

req = json.load(sys.stdin)
root = req["directory"]
if os.path.realpath(root) != root or not os.path.isdir(root) or root == "/":
    fail("Invalid project folder")
os.chdir(root)
rules = {}
paths = []
names = (".codenithignore", ".cursorignore", ".gitignore")
limit = 262144

def regular(path):
    info = os.lstat(path)
    return stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size <= limit

def read(path):
    if not regular(path):
        fail("Not a regular project file")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            fail("Not a regular project file")
        data = stream.read(limit + 1)
        if len(data) > limit:
            fail("File too large")
        return data

def onerror(error):
    raise error

count = total = 0
for folder, dirs, files in os.walk(".", onerror=onerror):
    count += len(dirs) + len(files)
    if count > 20000:
        fail("Project exceeds scan limit")
    dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in ("node_modules","vendor","target","build","out","dist","coverage","__pycache__") and not os.path.islink(os.path.join(folder,d))]
    for name in files:
        path = os.path.join(folder, name)[2:]
        if name in names:
            content = read(path)
            total += len(content)
            if total > 1048576:
                fail("Ignore files too large")
            rules[path] = content.decode("utf8")
        elif not name.startswith(".") and regular(path):
            paths.append(path)

stamp = hashlib.sha256(json.dumps(rules, sort_keys=True).encode()).hexdigest()
if req["action"] == "scan":
    print(json.dumps(dict(paths=paths, rules=rules, stamp=stamp)))
    sys.exit(0)
if stamp != req["stamp"]:
    fail("Ignore files changed")
if req["action"] in ("read", "hash"):
    result = {}
    size = 0
    present = set(paths)
    for path in req["paths"]:
        if path not in present:
            fail("File changed")
        data = read(path)
        if b"\x00" in data:
            continue
        try:
            data.decode("utf8")
        except UnicodeDecodeError:
            continue
        size += len(data)
        if size > 33554432:
            fail("Project exceeds 32 MiB")
        result[path] = hashlib.sha256(data).hexdigest() if req["action"] == "hash" else base64.b64encode(data).decode("ascii")
    print(json.dumps(result))
    sys.exit(0)

path = req["path"]
if req["action"] != "upload" or os.path.isabs(path) or any(p in ("", ".", "..") or p.startswith(".") for p in path.split("/")):
    fail("Invalid upload")
parent = os.path.dirname(path) or "."
if os.path.realpath(parent) != os.path.abspath(parent):
    fail("Invalid parent")
data = base64.b64decode(req["data"], validate=True)
if len(data) > limit:
    fail("Upload too large")
os.makedirs(parent, mode=0o700, exist_ok=True)
fd, tmp = tempfile.mkstemp(dir=parent)
try:
    with os.fdopen(fd,"wb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    if req["base"] is None:
        os.link(tmp, path)
    else:
        info = os.lstat(path)
        if path not in paths or not info.st_mode & 0o222 or info.st_uid != os.geteuid() or hashlib.sha256(read(path)).hexdigest() != req["base"]:
            fail("Remote changed")
        os.chmod(tmp, info.st_mode & 0o777)
        os.replace(tmp, path)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
print(json.dumps(hashlib.sha256(data).hexdigest()))
`;
