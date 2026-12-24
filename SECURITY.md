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
- Setting off a webhook without its secret, or reading that secret or a secret header back
- Getting round sign-in, invitations or same-origin checks
- A record, name, address or file that runs script in someone's browser
- Reading a file without access to the base it belongs to
- A small request that exhausts the server

## What we already know

- **An agent may be misled by text in a record.** That includes answers strangers send through a form.
  Give agents that read such records a read-only key.
- **An open form takes answers from anyone with its link**, up to 60 a minute. Close it when you are done.
- **Text in a record may also mislead an AI field.** The model gets that text marked as material and has
  no tools, and its answer goes into that one field, checked like any other value. The worst it can do
  there is a wrong value. A workflow that acts on such a field acts on what the model wrote.
- **AI fields send what their prompts name to the AI service**, and nothing else of the record. An open
  form can set them off, so `AI_PER_DAY` limits how often a base asks.
- **A deleted file stays on the server**, because undo and history can bring it back.
- **Files are not checked for viruses.** Only pictures are shown. All other files are downloads.
- **Whoever runs the server can read everything in it.** Passwords, keys and the secrets of webhooks are
  stored only as hashes. Secret headers for workflows have to be sent, so they are in the database as they are.
- **An editor decides what a workflow sends.** That includes secret headers, though only to the host they
  were made for.
- **The first account needs no invitation.** Make it before others can reach the server.
