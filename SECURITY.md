# Security policy

## Reporting a vulnerability

Please do **not** open a public issue. Report privately through GitHub: **Security tab → Report a vulnerability** on https://github.com/soumya530G/CodeMap.

Include what you found, how to reproduce it, and the affected version. You can expect an acknowledgement within about a week.

## Scope

CodeMap runs a local web server and can fetch repositories through plain `git`. Reports of particular interest: path traversal or writes outside CodeMap's config folder, the local server being reachable or exploitable from other origins, and command injection through repository links or file names.

## Supported versions

Only the latest release receives fixes.
