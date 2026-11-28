# AI Contribution Policy

This project **allows all types of contribution to be made with the assistance
of AI tools**, as long as you disclose that use and a human takes responsibility
for the result.

For example, you may use an agent to generate code, tests, documentation,
issues, and other such content. The maintainer develops this repository with AI
agents too. As long as the contribution follows the project's
[contribution guidelines](.github/CONTRIBUTING.md), it is welcome whether it was
created by a human or an agent.

## Summary

- AI may be used when contributing
- AI usage must be disclosed
- You must review, understand, and take responsibility for every change you
  submit
- Contribution guidelines must still be followed
- Abuse, such as spam, scams, or malicious content, is not allowed

## Disclosure

When an AI tool wrote or edited the code, tests, documentation, or description
of a pull request, end the pull request body with a disclosure line:

```md
> 🤖 AI disclosure: <tool or agent> was used for <code, tests, docs, or this
> description>.
```

- The [pull request template](.github/PULL_REQUEST_TEMPLATE.md) links this
  policy and has this line in a comment.
- Name each tool or agent you used, for example Claude Code or Codex.
- If an AI tool wrote an issue or a comment for you, say so in one line.
- Never remove a disclosure line another contributor left.

## Ownership

You are responsible for everything you submit, however it was produced. By
opening a pull request, you affirm that:

- A human reviewed every change before it was submitted.
- You understand the change and can explain it during review.
- You ran the checks in the contribution guidelines.

The maintainer may close a pull request, or rework it, when its author does not
understand the changes it makes.

## Secrets and private data

AgentBridge controls a Discord account. Never paste a bearer token, a Discord
token, private messages, or an unreported vulnerability into a third-party AI
service. Report vulnerabilities as described in the
[security policy](.github/SECURITY.md).

## Spam and abuse

Opening pull requests, issues, or comments in bulk with automated tools, without
reviewing them first, is treated as spam. Such contributions are closed, and
accounts that keep doing it may be blocked.

This policy is based on the
[AI Allowed policy, version 1.0.0](https://ai-policy.dev/policies/ai-allowed/1.0.0)
from 2026-09-20, adapted to require disclosure and human review. Read more about
this and other AI contribution policies on
[ai-policy.dev](https://ai-policy.dev/).
