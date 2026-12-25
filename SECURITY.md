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
- An agent doing more than its person can or let it do
- A public form showing anything but its own questions, or writing to a field it does not ask for
- Reading a file that somebody sent through a form without access to the base, or sending one to a form that
  does not ask for it
- Getting past the password of a form, or reading it back
- Any page but the page of a form showing inside a frame on another site
- A workflow or a change webhook sending to a host that is not in `SEND_TO`
- A script of a workflow reaching the network, files or memory of the server, or holding it up
- Setting off a webhook without its secret, or reading that secret, a secret header or a connection back
- Getting round sharing or same-origin checks. Signing in, invitations and accounts are in
  [Agent Access](https://github.com/levanify/agent-access-sdk)
- A record, name, address or file that runs script in someone's browser
- Reading a file without access to the base it belongs to
- A small request that exhausts the server

## What we already know

- **An agent may be misled by text in a record.** That includes answers strangers send through a form.
  Let agents that read such records only read.
- **An open form takes answers from anyone with its link**, up to 60 a minute. Close it when you are done.
- **A form that asks for files takes them from anyone with its link.** One file takes at most 10 MB, one
  answer 50 MB, and all files from forms half of what the base may hold. Files not sent with an answer go
  after a day.
- **A form that asks for a link lets anyone with its link search the names of those records.** Whoever sets
  it up has to turn that on, and the filter of the field limits which ones.
- **The password of a form is one for everybody.** Too many wrong tries close it to everybody without a pass
  for up to 15 minutes.
- **Limits on tries and uploads go by address.** Behind a proxy, `PROXIES` has to say how many there are.
- **Fields without equal values tell whether a value is there.** Who sends a form with such a question, or may not
  see all records, learns that a value is taken, one guess at a time.
- **Everybody who has a base sees with whom it is shared**, with their email addresses.
- **What AI wrote stays when its prompt changes.** Text made from a field that is hidden later is hidden with it only
  while the prompt names that field. Clear the AI field when you change what it may read.
- **Text in a record may also mislead an AI field.** The model gets that text marked as material and has
  no tools, and its answer goes into that one field, checked like any other value. The worst it can do
  there is a wrong value. A workflow that acts on such a field acts on what the model wrote.
- **AI fields send what their prompts name to the AI service**, and nothing else of the record. An open
  form can set them off, so `AI_PER_DAY` limits how often a base asks.
- **A deleted file stays on the server**, because undo and history can bring it back.
- **Files are not checked for viruses.** Only pictures are shown. All other files are downloads.
- **Whoever runs the server can read everything in it.** Passwords of forms and links and the secrets of webhooks are
  stored only as hashes. Secret headers, connections to other services and the secrets that sign change webhooks have to
  be used, so they are in the database as they are.
- **An editor decides what a workflow sends.** That includes secret headers, though only to the host they
  were made for. With mail set up, it includes emails to any address, up to 500 a day from one base.
- **Whoever leaves an organization keeps its bases for up to a minute**, and for up to 10 minutes while Agent Access
  cannot be reached.
