"""Pattern-based secrets scan (a Gitleaks substitute: Gitleaks isn't installed).

    python secrets-scan.py <repo>            # working tree
    python secrets-scan.py <repo> --history  # also every commit (git log -p)

Prints each hit with the matched text masked, so the report never repeats a secret.
"""
import os
import re
import subprocess
import sys

RULES = {
    'private-key': re.compile(r'-----BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----'),
    'aws-access-key': re.compile(r'\bAKIA[0-9A-Z]{16}\b'),
    'github-token': re.compile(r'\bgh[pousr]_[A-Za-z0-9]{36,}\b'),
    'slack-token': re.compile(r'\bxox[abposr]-[A-Za-z0-9-]{10,}'),
    'google-api-key': re.compile(r'\bAIza[0-9A-Za-z_\-]{35}\b'),
    'azure-storage-key': re.compile(r'AccountKey=[A-Za-z0-9+/=]{40,}'),
    'jwt': re.compile(r'\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}'),
    'connection-string-password': re.compile(r'(?i)(password|pwd)\s*=\s*[^;"\'\s]{4,}'),
    'sql-login-user': re.compile(r'(?i)\buser id\s*=\s*[^;"\']+'),
    'generic-secret-assignment': re.compile(r'(?i)["\']?(secret|api[_-]?key|access[_-]?token|client[_-]?secret)["\']?\s*[:=]\s*["\'][^"\']{8,}["\']'),
    'pbkdf2-hash': re.compile(r'pbkdf2-sha256\$\d+\$[A-Za-z0-9+/=]{16,}\$[A-Za-z0-9+/=]{20,}'),
}
SKIP_DIRS = {'node_modules', 'bin', 'obj', 'dist', '.angular', '.git', '.vs', '.test-artifacts', 'coverage'}
SKIP_EXT = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.dll', '.exe', '.pdb', '.zip', '.docx', '.xlsx', '.woff', '.woff2'}


def mask(text: str) -> str:
    return text[:6] + '…' + f'({len(text)} chars)'


def scan_text(label: str, text: str, hits: list) -> None:
    for number, line in enumerate(text.splitlines(), 1):
        for rule, pattern in RULES.items():
            for match in pattern.finditer(line):
                hits.append((rule, label, number, mask(match.group(0))))


def main() -> None:
    root = sys.argv[1]
    hits: list = []
    files = 0
    for folder, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in names:
            if os.path.splitext(name)[1].lower() in SKIP_EXT:
                continue
            path = os.path.join(folder, name)
            try:
                with open(path, encoding='utf-8', errors='ignore') as handle:
                    scan_text(os.path.relpath(path, root), handle.read(), hits)
                files += 1
            except OSError:
                pass
    print(f'working tree: {files} files scanned')
    if '--history' in sys.argv:
        log = subprocess.run(['git', '-C', root, 'log', '-p', '--all', '--no-color'], capture_output=True, text=True,
                             encoding='utf-8', errors='ignore').stdout
        scan_text('git-history', log, hits)
        print(f'git history: {len(log.splitlines())} lines scanned')
    by_rule: dict = {}
    for rule, label, number, masked in hits:
        by_rule.setdefault(rule, []).append(f'{label}:{number} {masked}')
    for rule, items in sorted(by_rule.items()):
        print(f'\n[{rule}] {len(items)} hit(s)')
        for item in sorted(set(items))[:40]:
            print('  ' + item)


if __name__ == '__main__':
    main()
