# Security policy

DGG Chat handles destiny.gg session cookies and login keys, so security reports are welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private reporting instead: the repository's **Security** tab › **Report a vulnerability**. Include steps to reproduce and the app version (Help › About).

Never include real cookies, login keys or passwords in a report.

## Scope

In scope: anything that could leak a user's destiny.gg session or login key, run code from chat content, let web content reach Node.js or the IPC bridge, or bypass the network allowlist (`src/main/http-proxy.ts`).

Out of scope: destiny.gg's own servers and website. Report those to destiny.gg.

## Supported versions

Only the latest release gets fixes.
