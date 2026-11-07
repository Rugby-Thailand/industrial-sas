import re

def sole_listener_owner(returncode, stdout, expected_pid):
    if returncode != 0 or not isinstance(expected_pid, int) or isinstance(expected_pid, bool) or expected_pid <= 0:
        return False
    records = stdout.splitlines()
    if not records or records[0] != f"p{expected_pid}":
        return False
    if any(re.fullmatch(r"(?:p[0-9]+|f[0-9]+)", line) is None for line in records):
        return False
    return [line for line in records if line.startswith("p")] == [f"p{expected_pid}"]
