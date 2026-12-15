# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in this project, please **do not** open a public issue with exploit details. Instead, contact the repository maintainer privately with:
- A clear description of the vulnerability and potential impact.
- Steps to reproduce or a minimal proof of concept.

## Hardening Checklist for Deployments
- Always set a strong `DASHBOARD_PASSWORD` and a unique 64-character `SESSION_SECRET` in `.env`.
- Run behind a TLS-terminating reverse proxy (Caddy/Nginx) so session cookies are transmitted with `Secure`.
- Keep `blocked_containers` and `allowed_system_units` minimal in `config.json`.
- Never commit `.env`, `config.json`, `auth.log`, or `overrides.json` to version control.
