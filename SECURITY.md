# Security

## Reporting a problem

Please do not open a public issue. Use
[GitHub's private report form](https://github.com/levanify/agent-tables-sdk/security/advisories/new).
Say what an attacker could do and the steps to show it.

Test against a server of your own, never someone else's.

## Supported version

Only the newest release, and `main`.

## What we want to hear about

- Reading or changing a base without the role for it
- An agent key doing more than its person can, or a read-only key changing anything
- A public form showing anything but its own questions, or writing to a field it does not ask for
- A workflow sending to a host that is not in `SEND_TO`
- Getting round sign-in, invitations or same-origin checks
- A record, name or address that runs script in someone's browser
- A small request that exhausts the server

## What we already know

- **An agent may be misled by text in a record.** That includes answers strangers send through a form.
  Give agents that read such records a read-only key.
- **An open form takes answers from anyone with its link**, up to 60 a minute. Close it when you are done.
- **Whoever runs the server can read everything in it.** Passwords and keys are stored only as hashes.
- **The first account needs no invitation.** Make it before others can reach the server.
