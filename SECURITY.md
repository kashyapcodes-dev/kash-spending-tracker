# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private vulnerability reporting: the **Security** tab of this repository, then **Report a vulnerability**.

Include what you found, how to reproduce it, and the impact. You will get an acknowledgement; there is no paid bug bounty.

## Scope

Kash handles financial data. Of particular interest: authorization bypass between budgets, secrets reaching logs or the client, and anything that lets AI-generated content execute.

## Supported versions

Pre-1.0: only the latest commit on `main` is supported.
