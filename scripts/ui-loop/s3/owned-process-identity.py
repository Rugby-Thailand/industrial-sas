#!/usr/bin/env python3
"""Read one PID identity only; no process mutation, command args or environment."""
import ctypes, json, os, re, subprocess, sys

def read_identity(pid):
    if not isinstance(pid, int) or pid < 1:
        raise ValueError('Invalid PID')
    env = {**os.environ, 'LC_ALL': 'C', 'TZ': 'UTC'}
    result = subprocess.run(['/bin/ps', '-p', str(pid), '-o', 'pid=', '-o', 'ppid=', '-o', 'lstart='], capture_output=True, text=True, env=env, timeout=3)
    match = re.fullmatch(r'\s*(\d+)\s+(\d+)\s+(.+?)\s*', result.stdout)
    if result.returncode or not match:
        return None
    lib = ctypes.CDLL('/usr/lib/libproc.dylib')
    lib.proc_pidpath.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    lib.proc_pidpath.restype = ctypes.c_int
    buf = ctypes.create_string_buffer(4096)
    if lib.proc_pidpath(pid, buf, len(buf)) <= 0:
        return None
    cwd = subprocess.run(['/usr/sbin/lsof', '-a', '-p', str(pid), '-d', 'cwd', '-Fn'], capture_output=True, text=True, timeout=3)
    names = [s[1:] for s in cwd.stdout.splitlines() if s.startswith('n')]
    if cwd.returncode or len(names) != 1:
        return None
    return {'pid': int(match[1]), 'parentPid': int(match[2]), 'startedAt': match[3], 'cwd': os.path.realpath(names[0]), 'executable': os.path.realpath(os.fsdecode(buf.value))}

if __name__ == '__main__':
    try:
        if len(sys.argv) != 2: raise ValueError('Expected one PID')
        print(json.dumps(read_identity(int(sys.argv[1]))))
    except Exception:
        print(json.dumps({'error': 'IdentityUnavailable'}))
        sys.exit(1)
