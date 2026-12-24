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
- A workflow or a change webhook sending to a host that is not in `SEND_TO`
- A script of a workflow reaching the network, files or memory of the server, or holding it up
- Setting off a webhook without its secret, or reading that secret, a secret header or a connection back
- Getting round sign-in, invitations or same-origin checks
- A record, name, address or file that runs script in someone's browser
- Reading a file without access to the base it belongs to
- A small request that exhausts the server

## What we already know

- **An agent may be misled by text in a record.** That includes answers strangers send through a form.
  Give agents that read such records a read-only key.
- **An open form takes answers from anyone with its link**, up to 60 a minute. Close it when you are done.
- **A deleted file stays on the server**, because undo and history can bring it back.
- **Files are not checked for viruses.** Only pictures are shown. All other files are downloads.
- **Whoever runs the server can read everything in it.** Passwords, keys and the secrets of webhooks are
  stored only as hashes. Secret headers, connections to other services and the secrets that sign change webhooks have to
  be used, so they are in the database as they are.
- **An editor decides what a workflow sends.** That includes secret headers, though only to the host they
  were made for. With mail set up, it includes emails to any address, up to 500 a day from one base.
- **The first account needs no invitation.** Make it before others can reach the server.
