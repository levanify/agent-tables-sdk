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
- Reading a file that somebody sent through a form without access to the base, or sending one to a form that
  does not ask for it
- Getting past the password of a form, or reading it back
- Any page but the page of a form showing inside a frame on another site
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
- **A form that asks for files takes them from anyone with its link.** One file takes at most 10 MB, one
  answer 50 MB, and all files from forms half of what the base may hold. Files not sent with an answer go
  after a day.
- **A form that asks for a link lets anyone with its link search the names of those records.** Whoever sets
  it up has to turn that on, and the filter of the field limits which ones.
- **The password of a form is one for everybody.** Too many wrong tries close it to everybody without a pass
  for up to 15 minutes.
- **Limits on tries and uploads go by address.** Behind a proxy, `PROXIES` has to say how many there are.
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
